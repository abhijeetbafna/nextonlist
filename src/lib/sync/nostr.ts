// Nostr relay transport (spec §2.3). Payloads are AES-GCM encrypted with the
// account data key (see identity.ts) before they ever reach a relay; events are
// additionally signed with the identity signing key and verified on receipt.
// Kind 30078 (NIP-78 application-specific, parameterized replaceable) with a
// `d` tag carrying the Automerge doc id — relays keep the newest per signer.

import {
  finalizeEvent,
  SimplePool,
  verifyEvent,
  type EventTemplate,
  type Filter,
  type NostrEvent,
} from "nostr-tools";

export const DEFAULT_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];

const SYNC_KIND = 30078;
const PUBLISH_TIMEOUT_MS = 8_000;
const FETCH_TIMEOUT_MS = 12_000;

export function buildSyncEvent(input: {
  encryptedPayload: string;
  signingPriv: Uint8Array;
  docId: string;
  extraTags?: string[][];
  createdAtSec?: number;
}): NostrEvent {
  const template: EventTemplate = {
    kind: SYNC_KIND,
    content: input.encryptedPayload,
    tags: [["d", input.docId], ["client", "nextonlist-sync-v1"], ...(input.extraTags ?? [])],
    created_at: input.createdAtSec ?? Math.floor(Date.now() / 1000),
  };
  return finalizeEvent(template, input.signingPriv);
}

/** Incremental change event: unique `d` per head-set so no device can overwrite another's (audit C-1). */
export function buildIncrementalEvent(input: {
  encryptedPayload: string;
  signingPriv: Uint8Array;
  docId: string;
  heads: string[];
  baseHeads: string[];
}): NostrEvent {
  const headKey = (input.heads[0] ?? "x").slice(0, 16);
  return buildSyncEvent({
    encryptedPayload: input.encryptedPayload,
    signingPriv: input.signingPriv,
    docId: `${input.docId}:inc:${headKey}`,
    extraTags: [
      ["client", "nextonlist-sync-v2"],
      ["heads", input.heads.join(",")],
      ["base", input.baseHeads.join(",")],
    ],
  });
}

export type SyncEventClass =
  | "snapshot"
  | "incremental"
  | "device-auth"
  | "device-enroll"
  | "device-revoke"
  | "attachment"
  | "pairing"
  | "other";

export function classifySyncEvent(event: NostrEvent, docId: string): SyncEventClass {
  const d = event.tags.find(([k]) => k === "d")?.[1] ?? "";
  if (d === docId) return "snapshot";
  if (d.startsWith(`${docId}:inc:`)) return "incremental";
  if (d.startsWith("device-auth:")) return "device-auth";
  if (d.startsWith("device-enroll:")) return "device-enroll";
  if (d.startsWith("device-revoke:")) return "device-revoke";
  if (d.startsWith("attachment:")) return "attachment";
  if (d.startsWith("pairing-")) return "pairing";
  return "other";
}

export function verifySyncEvent(
  event: NostrEvent,
  expectedPubkeyHex: string,
  docId: string,
): boolean {
  if (!verifyEvent(event)) return false;
  if (event.pubkey !== expectedPubkeyHex) return false;
  if (event.kind !== SYNC_KIND) return false;
  return event.tags.some(([k, v]) => k === "d" && v === docId);
}

async function settleWithTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("relay timeout")), ms)),
  ]);
}

export async function publishSyncEvent(
  event: NostrEvent,
  relays: string[],
): Promise<{ ok: string[]; failed: string[] }> {
  const pool = new SimplePool();
  try {
    const results = await Promise.allSettled(
      relays.map((url) =>
        settleWithTimeout(
          pool.publish([url], event)[0] ?? Promise.resolve(url),
          PUBLISH_TIMEOUT_MS,
        ),
      ),
    );
    const ok: string[] = [];
    const failed: string[] = [];
    results.forEach((r, i) =>
      r.status === "fulfilled" ? ok.push(relays[i]) : failed.push(relays[i]),
    );
    return { ok, failed };
  } finally {
    pool.close(relays);
  }
}

/**
 * Collect events from relays, resolving on full EOSE *or* timeout with
 * whatever arrived. Partial results matter: with slow/flaky relays an
 * all-or-nothing fetch discards a good relay's events because another relay
 * hung, which can block convergence indefinitely. `ok` is false only when
 * nothing answered (no EOSE and no events).
 */
async function collectEvents(
  relays: string[],
  filter: Filter,
): Promise<{ events: NostrEvent[]; ok: boolean }> {
  if (relays.length === 0) return { events: [], ok: true };
  const pool = new SimplePool();
  try {
    return await new Promise((resolve) => {
      const byId = new Map<string, NostrEvent>();
      let eosed = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        try {
          sub.close();
        } catch {
          // Already closed.
        }
        resolve({
          events: [...byId.values()].filter((e) => verifyEvent(e) && e.kind === SYNC_KIND),
          ok: eosed > 0 || byId.size > 0,
        });
      };
      const sub = pool.subscribe(relays, filter, {
        onevent: (ev) => {
          if (ev.kind === SYNC_KIND && verifyEvent(ev)) byId.set(ev.id, ev);
        },
        oneose: () => {
          eosed++;
          if (eosed >= relays.length) finish();
        },
      });
      setTimeout(finish, FETCH_TIMEOUT_MS);
    });
  } finally {
    pool.close(relays);
  }
}

/** Fetch every kind-30078 event by the given authors (snapshots, increments, certs, chunks…). */
export async function fetchAllSyncEvents(input: {
  authors: string[];
  relays: string[];
}): Promise<{ events: NostrEvent[]; ok: boolean }> {
  if (input.authors.length === 0) return { events: [], ok: true };
  return collectEvents(input.relays, { kinds: [SYNC_KIND], authors: input.authors });
}

export async function fetchSyncEvents(input: {
  pubkeyHex: string;
  docId: string;
  relays: string[];
}): Promise<{ events: NostrEvent[]; ok: boolean }> {
  const { events, ok } = await fetchAllSyncEvents({
    authors: [input.pubkeyHex],
    relays: input.relays,
  });
  return { events: events.filter((e) => verifySyncEvent(e, input.pubkeyHex, input.docId)), ok };
}

/** Fetch events by a single tag value (pairing offers/answers rendezvous). */
export async function fetchSyncEventsByTag(
  tagKey: string,
  tagValue: string,
  relays: string[],
): Promise<{ events: NostrEvent[]; ok: boolean }> {
  const filter: Filter = { kinds: [SYNC_KIND] };
  (filter as unknown as Record<string, unknown>)[`#${tagKey}`] = [tagValue];
  return collectEvents(relays, filter);
}

export async function publishSyncEvents(
  events: NostrEvent[],
  relays: string[],
): Promise<{ ok: string[]; failed: string[] }> {
  const ok = new Set<string>();
  const failed = new Set<string>(relays);
  for (const event of events) {
    const res = await publishSyncEvent(event, relays);
    res.ok.forEach((r) => {
      ok.add(r);
      failed.delete(r);
    });
  }
  return { ok: [...ok], failed: [...failed] };
}

export { verifyEvent };
