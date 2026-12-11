// Synchronization orchestration: pull (certificates → verify → decrypt →
// CRDT-merge snapshots + incremental changes) then push (incremental change
// event, or a compacting snapshot). Local changes never block on the network;
// statuses distinguish acknowledged publication from mere queueing, and a
// partial relay success is reported as such — never as fully synchronized.

import type { NostrEvent } from "nostr-tools";
import { blobGet, blobPut, kvGet, kvSet } from "../local-db";
import {
  advanceEpoch,
  currentUser,
  decryptWithDataKey,
  deriveEpochKey,
  encryptWithDataKey,
  getCurrentEpoch,
  getDeviceId,
  getDevicePubkeyHex,
  getDeviceSigningSecret,
  getSigningSecret,
  learnEpochKey,
} from "../identity/identity";
import {
  applyEncodedChanges,
  decodeDoc,
  docSnapshot,
  encodeChangesSince,
  encodeDoc,
  getHeads,
  mergeDocs,
} from "./doc";
import { buildDeviceCert, isAuthorizedSigner, parseDeviceRegistry } from "./device";
import { buildKeyEpochAnnouncement, buildKeyWrap, parseKeyEvents, unwrapKeyWrap } from "./keys";
import {
  buildIncrementalEvent,
  buildSyncEvent,
  classifySyncEvent,
  DEFAULT_RELAYS,
  fetchAllSyncEvents,
  publishSyncEvent,
  publishSyncEvents,
} from "./nostr";
import {
  assembleAttachment,
  buildChunkEvent,
  MAX_SYNCABLE_ATTACHMENT_BYTES,
  sha256Hex,
  splitChunks,
} from "./attachments";
import { exportDocBytes, loadDoc, mutateDoc, replaceDoc, setDocChangeListener } from "./store";

export type SyncState =
  | "local-only"
  | "sync-pending"
  | "synchronizing"
  | "synchronized"
  | "published-partial"
  | "offline"
  | "sync-error";

export interface SyncStatus {
  state: SyncState;
  lastOkAt: string | null;
  lastError: string | null;
  relays: string[];
  /** Last time relays answered a pull. Relay acks prove publication, never that another device retrieved/merged. */
  lastCheckedAt: string | null;
}

const RELAYS_KEY = "sync-relays";
const STATUS_KEY = "sync-status";
const LAST_HEADS_KEY = "sync-last-published-heads";
const INC_COUNT_KEY = "sync-inc-count";
const SNAPSHOT_COMPACT_EVERY = 20;

let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let rerunQueued = false;
let listenerRegistered = false;

export async function getSyncStatus(): Promise<SyncStatus> {
  const saved = await kvGet<Partial<SyncStatus>>(STATUS_KEY);
  const relays = await getRelays();
  return {
    state: saved?.state ?? "local-only",
    lastOkAt: saved?.lastOkAt ?? null,
    lastError: saved?.lastError ?? null,
    relays,
    lastCheckedAt: (await kvGet<string>("sync-last-pull-at")) ?? null,
  };
}

async function setStatus(patch: Partial<SyncStatus>): Promise<void> {
  const cur = await getSyncStatus();
  await kvSet(STATUS_KEY, { ...cur, ...patch });
}

export async function getRelays(): Promise<string[]> {
  const saved = await kvGet<string[]>(RELAYS_KEY);
  // An explicitly saved empty list means "local-only" (sync off) and must be
  // honored — defaults apply only before the user has ever saved relays.
  return saved ?? [...DEFAULT_RELAYS];
}

export async function setRelays(relays: string[]): Promise<void> {
  await kvSet(
    RELAYS_KEY,
    relays.filter((r) => r.startsWith("wss://") || r.startsWith("ws://")),
  );
}

export function initSync(): void {
  if (listenerRegistered) return;
  listenerRegistered = true;
  setDocChangeListener(() => scheduleSync());
  // Pull when the user returns to the tab: without this, an idle device
  // never fetches changes published by other devices until it mutates
  // something or is reloaded.
  if (typeof window !== "undefined") {
    const kick = () => {
      if (document.visibilityState === "visible") scheduleSync();
    };
    window.addEventListener("focus", kick);
    document.addEventListener("visibilitychange", kick);
  }
}

export function scheduleSync(): void {
  if (typeof window === "undefined") return;
  clearTimeout(timer);
  void setStatus({ state: "sync-pending" });
  timer = setTimeout(() => void syncNow(), 1500);
}

export async function syncNow(): Promise<SyncStatus> {
  const user = currentUser();
  const devicePriv = getDeviceSigningSecret();
  if (!user || !devicePriv) return getSyncStatus();
  if (running) {
    rerunQueued = true;
    return getSyncStatus();
  }
  running = true;
  try {
    const relays = await getRelays();
    if (relays.length === 0) {
      // Local-only mode: user cleared the relay list in Settings.
      await setStatus({ state: "local-only", lastError: null });
      return getSyncStatus();
    }
    await setStatus({ state: "synchronizing", lastError: null });
    const local = await loadDoc();
    const docId = docSnapshot(local).meta.docId;
    const notes: string[] = [];

    // Phase 1 pull: account-root events (legacy snapshots + device certs).
    const first = await fetchAllSyncEvents({ authors: [user.id], relays });
    let pullOk = first.ok;
    let allEvents = first.events;
    const registry0 = parseDeviceRegistry(allEvents, user.id);
    const devicePubs = [...registry0.trusted];
    const ownDevicePub = getDevicePubkeyHex();

    // Phase 2 pull: device-signed events from every chain-trusted device.
    const extraAuthors = [
      ...new Set([...devicePubs, ...(ownDevicePub ? [ownDevicePub] : [])]),
    ].filter((p) => p !== user.id);
    if (extraAuthors.length > 0) {
      const second = await fetchAllSyncEvents({ authors: extraAuthors, relays });
      pullOk = pullOk && second.ok;
      const seen = new Set(allEvents.map((e) => e.id));
      allEvents = [...allEvents, ...second.events.filter((e) => !seen.has(e.id))];
    }
    if (!pullOk) notes.push("Pull failed (relays unreachable); publishing local state only.");
    if (pullOk) await kvSet("sync-last-pull-at", new Date().toISOString());

    const registry = parseDeviceRegistry(allEvents, user.id);
    const authorized = allEvents.filter(
      (e) => e.pubkey === user.id || isAuthorizedSigner(e, user.id, registry),
    );

    // Key epochs: learn rotated keys addressed to this device *before* any
    // decryption, self-heal rotation distribution on root devices, and pause
    // publishing when this device knows keys rotated but lacks the new key —
    // publishing under the old key would hand future data to the revoked
    // device that still holds it.
    let pushBlockedReason: string | null = null;
    try {
      const keyInfo = parseKeyEvents(allEvents, user.id);
      if (ownDevicePub) {
        for (const w of keyInfo.wraps) {
          if (w.targetPubHex !== ownDevicePub) continue;
          const learned = unwrapKeyWrap(w, devicePriv, user.id);
          if (learned) await learnEpochKey(w.epoch, learned);
        }
      }
      const rootPrivNow = getSigningSecret();
      if (rootPrivNow) {
        let latestRevokedAt = 0;
        let latestRevokedPub = "";
        for (const [pub, at] of registry.revokedAt) {
          if (at > latestRevokedAt) {
            latestRevokedAt = at;
            latestRevokedPub = pub;
          }
        }
        let desired = Math.max(keyInfo.currentEpoch, getCurrentEpoch());
        const annAt = keyInfo.announcements.get(keyInfo.currentEpoch)?.revokedAtSec ?? 0;
        const covered = getCurrentEpoch() > keyInfo.currentEpoch || annAt >= latestRevokedAt;
        if (latestRevokedPub && !covered) {
          desired = keyInfo.currentEpoch + 1;
          const ann = buildKeyEpochAnnouncement({
            rootPriv: rootPrivNow,
            epoch: desired,
            revokedPubHex: latestRevokedPub,
            revokedAtSec: latestRevokedAt,
          });
          const annRes = await publishSyncEvent(ann, relays);
          if (annRes.ok.length > 0) {
            await advanceEpoch(desired);
            allEvents.push(ann);
          } else {
            pushBlockedReason =
              "A device revocation needs an encryption-key rotation, but the rotation announcement could not be published. Publishing is paused until relays are reachable.";
            notes.push("Key rotation pending relay publication.");
          }
        }
        if (!pushBlockedReason && desired > 0) {
          const epochKey = deriveEpochKey(desired);
          if (epochKey) {
            const haveWrap = new Set(
              keyInfo.wraps.filter((w) => w.epoch === desired).map((w) => w.targetPubHex),
            );
            const missing = [...registry.trusted].filter(
              (p) => p !== user.id && !registry.revoked.has(p) && !haveWrap.has(p),
            );
            if (missing.length > 0) {
              const wraps = missing.map((t) =>
                buildKeyWrap({
                  rootPriv: rootPrivNow,
                  epoch: desired,
                  targetPubHex: t,
                  keyBytes: epochKey,
                }),
              );
              const wrapRes = await publishSyncEvents(wraps, relays);
              if (wrapRes.ok.length === 0) {
                notes.push(
                  "Encryption-key distribution incomplete; it will retry on the next sync.",
                );
              }
            }
          }
        }
      }
      if (!pushBlockedReason && keyInfo.currentEpoch > getCurrentEpoch()) {
        pushBlockedReason = `Encryption keys were rotated (epoch ${keyInfo.currentEpoch}) but this device has not received the new key yet. Publishing is paused so new data is not encrypted under a revoked device's key.`;
      }
    } catch {
      notes.push("Key-epoch processing incomplete; continuing with known keys.");
    }

    // Merge snapshots (CRDT merge — never a wholesale replace).
    let merged = local;
    for (const ev of authorized) {
      if (classifySyncEvent(ev, docId) !== "snapshot") continue;
      try {
        merged = await mergeDocs(merged, await decodeDoc(await decryptWithDataKey(ev.content)));
      } catch {
        // Undecryptable/corrupt snapshot: skip, never fail the merge.
      }
    }

    // Apply incremental events; retry passes handle out-of-order delivery.
    const pending: { event: NostrEvent; bytes: Uint8Array | null }[] = [];
    for (const ev of authorized) {
      if (classifySyncEvent(ev, docId) !== "incremental") continue;
      pending.push({ event: ev, bytes: null });
    }
    let progress = true;
    while (progress && pending.length > 0) {
      progress = false;
      for (let i = pending.length - 1; i >= 0; i--) {
        const item = pending[i];
        try {
          item.bytes ??= await decryptWithDataKey(item.event.content);
          merged = await applyEncodedChanges(merged, item.bytes);
          pending.splice(i, 1);
          progress = true;
        } catch {
          // Missing predecessor changes — retry next pass; snapshot merge is the backstop.
        }
      }
    }
    if (pending.length > 0)
      notes.push(`${pending.length} incremental event(s) could not be applied yet.`);

    if (JSON.stringify(await getHeads(merged)) !== JSON.stringify(await getHeads(local))) {
      await replaceDoc(merged);
    }

    // Ensure this device's certificate exists (root-signed), once per device.
    // Paired devices have no root key: their enrollment certificate was
    // published by the enrolling device, and they never mint root certs.
    if (
      ownDevicePub &&
      !registry.certs.has(ownDevicePub) &&
      !registry.enrollments.has(ownDevicePub)
    ) {
      const rootPriv = getSigningSecret();
      const deviceId = getDeviceId() ?? "";
      if (rootPriv) {
        const cert = buildDeviceCert({
          rootPriv,
          devicePubHex: ownDevicePub,
          deviceId,
          name: "This device",
        });
        const certRes = await publishSyncEvent(cert, relays);
        if (certRes.ok.length === 0) notes.push("Device certificate could not be published yet.");
      }
    }

    // Push: incremental changes since last acked heads, else compacting
    // snapshot. Skipped entirely while a key rotation is pending for this
    // device (see epoch block above) — encrypting under the old key would
    // expose new data to the revoked device.
    let ok: string[] = [];
    let failed: string[] = [];
    if (!pushBlockedReason) {
      const currentDoc = await loadDoc();
      const headsNow = await getHeads(currentDoc);
      const lastHeads = await kvGet<string[]>(LAST_HEADS_KEY);
      const incCount = (await kvGet<number>(INC_COUNT_KEY)) ?? 0;
      const snapshotBytes = await encodeDoc(currentDoc);
      let event: NostrEvent;
      let isSnapshot = false;
      if (!lastHeads || incCount >= SNAPSHOT_COMPACT_EVERY) {
        isSnapshot = true;
        event = buildSyncEvent({
          encryptedPayload: await encryptWithDataKey(snapshotBytes),
          signingPriv: devicePriv,
          docId,
        });
      } else {
        const changes = await encodeChangesSince(currentDoc, lastHeads);
        if (changes.length >= snapshotBytes.length) {
          isSnapshot = true;
          event = buildSyncEvent({
            encryptedPayload: await encryptWithDataKey(snapshotBytes),
            signingPriv: devicePriv,
            docId,
          });
        } else {
          event = buildIncrementalEvent({
            encryptedPayload: await encryptWithDataKey(changes),
            signingPriv: devicePriv,
            docId,
            heads: headsNow,
            baseHeads: lastHeads,
          });
        }
      }
      const published = await publishSyncEvent(event, relays);
      ok = published.ok;
      failed = published.failed;
      if (ok.length > 0) {
        await kvSet(LAST_HEADS_KEY, headsNow);
        await kvSet(INC_COUNT_KEY, isSnapshot ? 0 : incCount + 1);
      }
    }

    // Attachments: fetch missing blobs, publish unpublished ones (best-effort).
    // Publishing new blobs also pauses while a rotation is pending; fetching
    // already-published blobs under older epochs still works via decrypt.
    try {
      await syncAttachments({
        relays,
        devicePriv,
        events: authorized,
        docId,
        publishEnabled: !pushBlockedReason,
      });
    } catch {
      notes.push("Attachment transfer incomplete; will retry next sync.");
    }

    if (pushBlockedReason) {
      await setStatus({
        state: "sync-error",
        lastError: `${pushBlockedReason}${notes.length ? " " + notes.join(" ") : ""}`,
      });
    } else if (ok.length === 0) {
      await setStatus({
        state: "offline",
        lastError: `No relay acknowledged publication (${failed.length} unreachable). Changes stay queued locally.${notes.length ? " " + notes.join(" ") : ""}`,
      });
    } else if (failed.length > 0 || notes.length > 0) {
      await setStatus({
        state: "published-partial",
        lastOkAt: new Date().toISOString(),
        lastError: notes.length
          ? notes.join(" ")
          : `Published to ${ok.length}/${relays.length} relays.`,
      });
    } else {
      await setStatus({
        state: "synchronized",
        lastOkAt: new Date().toISOString(),
        lastError: null,
      });
    }
  } catch (err) {
    await setStatus({
      state: "sync-error",
      lastError: err instanceof Error ? err.message : "Synchronization failed.",
    });
  } finally {
    running = false;
    if (rerunQueued) {
      rerunQueued = false;
      setTimeout(() => void syncNow(), 0);
    }
  }
  return getSyncStatus();
}

async function syncAttachments(input: {
  relays: string[];
  devicePriv: Uint8Array;
  events: NostrEvent[];
  docId: string;
  publishEnabled?: boolean;
}): Promise<void> {
  const doc = docSnapshot(await loadDoc());
  for (const meta of Object.values(doc.attachments)) {
    const blob = await blobGet(meta.file_path);
    if (!blob && meta.sha256) {
      // Missing locally: assemble from relay chunks if available.
      try {
        const bytes = await assembleAttachment(
          input.events,
          meta.id,
          meta.sha256,
          decryptWithDataKey,
        );
        await blobPut(meta.file_path, bytes.buffer as ArrayBuffer);
      } catch {
        // Not (fully) available on relays yet — metadata stays, blob remains missing.
      }
      continue;
    }
    if (!blob) continue;
    if (input.publishEnabled === false) continue;
    if (blob.byteLength > MAX_SYNCABLE_ATTACHMENT_BYTES) continue;
    const sha = meta.sha256 ?? (await sha256Hex(new Uint8Array(blob)));
    if ((await kvGet<string>(`att-pub:${meta.id}`)) === sha) continue;
    if (!meta.sha256) {
      await mutateDoc("stamp attachment hash", (d) => {
        const row = d.attachments[meta.id];
        if (row) row.sha256 = sha;
      });
    }
    const chunks = splitChunks(new Uint8Array(blob));
    const events: NostrEvent[] = [];
    for (let i = 0; i < chunks.length; i++) {
      events.push(
        buildChunkEvent({
          encryptedChunk: await encryptWithDataKey(chunks[i]),
          metaId: meta.id,
          index: i,
          total: chunks.length,
          sha256: sha,
          signingPriv: input.devicePriv,
        }),
      );
    }
    const res = await publishSyncEvents(events, input.relays);
    if (res.ok.length > 0) await kvSet(`att-pub:${meta.id}`, sha);
  }
}
