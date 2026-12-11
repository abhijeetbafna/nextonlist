// Encryption-key epochs (revocation hardening). The account data key is not
// static: every device revocation rotates it to a new epoch. Epoch 0 is the
// legacy key derived from the seed (`nextonlist/data-key/v1`); epoch n ≥ 1 is
// derived by root devices as HKDF(seed, `nextonlist/data-key/epoch-${n}`) and
// distributed to each remaining authorized device wrapped (NIP-44) to that
// device's pubkey. A revoked *paired* device therefore cannot decrypt data
// encrypted after the rotation: it never receives the new key, and wraps for
// other devices are ciphertext to it. (A revoked device that holds the root
// seed can derive every epoch — revoking a phrase-restored device still
// requires account rotation; see docs/SECURITY.md.)
//
// Only root-signed events are accepted: announcements (`d=key-epoch:<n>`,
// plaintext metadata) and wraps (`d=key-wrap:<n>:<targetPubHex>`, NIP-44
// ciphertext of the base64 epoch key). Taking the maximum announced epoch is
// safe against downgrade: a stale announcement can never lower the epoch.

import { finalizeEvent, nip44, verifyEvent, type NostrEvent } from "nostr-tools";

export const MAX_KEY_EPOCH = 10_000;

export interface KeyEpochAnnouncement {
  epoch: number;
  revokedPubHex: string;
  /** created_at (epoch seconds) of the revocation this rotation covers. */
  revokedAtSec: number;
  eventId: string;
}

export interface KeyWrap {
  epoch: number;
  targetPubHex: string;
  event: NostrEvent;
}

export interface KeyEpochInfo {
  /** Highest announced epoch (0 when no announcement exists — legacy). */
  currentEpoch: number;
  announcements: Map<number, KeyEpochAnnouncement>;
  wraps: KeyWrap[];
}

const HEX64 = /^[0-9a-f]{64}$/;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function validEpoch(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_KEY_EPOCH;
}

export function buildKeyEpochAnnouncement(input: {
  rootPriv: Uint8Array;
  epoch: number;
  revokedPubHex: string;
  revokedAtSec: number;
  createdAtSec?: number;
}): NostrEvent {
  return finalizeEvent(
    {
      kind: 30078,
      content: JSON.stringify({
        v: 1,
        type: "key-epoch",
        epoch: input.epoch,
        revokedPubHex: input.revokedPubHex,
        revokedAtSec: input.revokedAtSec,
      }),
      tags: [
        ["d", `key-epoch:${input.epoch}`],
        ["client", "nextonlist-device-v1"],
      ],
      created_at: input.createdAtSec ?? Math.floor(Date.now() / 1000),
    },
    input.rootPriv,
  );
}

/** Wrap an epoch key to one device pubkey (NIP-44, sender = root key). */
export function buildKeyWrap(input: {
  rootPriv: Uint8Array;
  epoch: number;
  targetPubHex: string;
  keyBytes: Uint8Array;
}): NostrEvent {
  if (!HEX64.test(input.targetPubHex)) throw new Error("Invalid target device public key.");
  if (!validEpoch(input.epoch)) throw new Error("Invalid key epoch.");
  if (input.keyBytes.length !== 32) throw new Error("Epoch keys are 32 bytes.");
  const convKey = nip44.getConversationKey(input.rootPriv, input.targetPubHex);
  return finalizeEvent(
    {
      kind: 30078,
      content: nip44.encrypt(b64(input.keyBytes), convKey),
      tags: [
        ["d", `key-wrap:${input.epoch}:${input.targetPubHex}`],
        ["client", "nextonlist-device-v1"],
      ],
      created_at: Math.floor(Date.now() / 1000),
    },
    input.rootPriv,
  );
}

export function parseKeyEvents(events: NostrEvent[], accountPubkeyHex: string): KeyEpochInfo {
  const announcements = new Map<number, KeyEpochAnnouncement>();
  const wraps: KeyWrap[] = [];
  const sorted = [...events].sort((a, b) => a.created_at - b.created_at);
  for (const ev of sorted) {
    if (ev.pubkey !== accountPubkeyHex || ev.kind !== 30078 || !verifyEvent(ev)) continue;
    const d = ev.tags.find(([k]) => k === "d")?.[1] ?? "";
    if (d.startsWith("key-epoch:")) {
      const epoch = Number(d.slice("key-epoch:".length));
      if (!validEpoch(epoch)) continue;
      let content: Record<string, unknown>;
      try {
        content = JSON.parse(ev.content) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (content.type !== "key-epoch" || content.epoch !== epoch) continue;
      if (!announcements.has(epoch)) {
        announcements.set(epoch, {
          epoch,
          revokedPubHex: typeof content.revokedPubHex === "string" ? content.revokedPubHex : "",
          revokedAtSec:
            typeof content.revokedAtSec === "number" && content.revokedAtSec > 0
              ? content.revokedAtSec
              : ev.created_at,
          eventId: ev.id,
        });
      }
    } else if (d.startsWith("key-wrap:")) {
      const parts = d.split(":");
      const epoch = Number(parts[1]);
      const targetPubHex = (parts[2] ?? "").toLowerCase();
      if (!validEpoch(epoch) || !HEX64.test(targetPubHex)) continue;
      wraps.push({ epoch, targetPubHex, event: ev });
    }
  }
  const currentEpoch = announcements.size ? Math.max(...announcements.keys()) : 0;
  return { currentEpoch, announcements, wraps };
}

/**
 * Unwrap an epoch key addressed to this device. Returns null on any failure
 * (wrong device, tampered ciphertext, wrong length) — callers treat null as
 * "key not received" and must not fall back to publishing under an old key.
 */
export function unwrapKeyWrap(
  wrap: KeyWrap,
  devicePriv: Uint8Array,
  accountPubkeyHex: string,
): Uint8Array | null {
  try {
    if (wrap.event.pubkey !== accountPubkeyHex || !verifyEvent(wrap.event)) return null;
    const convKey = nip44.getConversationKey(devicePriv, accountPubkeyHex);
    const plain = nip44.decrypt(wrap.event.content, convKey);
    const key = fromB64(plain);
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}
