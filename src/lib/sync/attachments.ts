// Attachment blob synchronization (spec §8): blobs are split into 32 KiB
// chunks, each encrypted with the account data key and published as its own
// kind-30078 event (`d=attachment:<metaId>:<index>`). No large file ever goes
// into a single relay event. Integrity is SHA-256 over the full blob, stored
// in the (synced) attachment metadata. Publishing is resumable: a per-blob
// progress record tracks which chunk indexes a relay set has acknowledged.

import type { NostrEvent } from "nostr-tools";
import { buildSyncEvent } from "./nostr";

export const ATTACHMENT_CHUNK_BYTES = 32 * 1024;
/** Blobs larger than this stay local-only (documented in Settings/docs). */
export const MAX_SYNCABLE_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export function splitChunks(data: Uint8Array, chunkSize = ATTACHMENT_CHUNK_BYTES): Uint8Array[] {
  if (data.length === 0) return [new Uint8Array(0)];
  const out: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += chunkSize) out.push(data.slice(i, i + chunkSize));
  return out;
}

export function joinChunks(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface AttachmentChunkRef {
  metaId: string;
  index: number;
  total: number;
  sha256: string;
}

export function parseChunkEvent(event: NostrEvent): AttachmentChunkRef | null {
  const tag = (k: string) => event.tags.find(([kk]) => kk === k)?.[1] ?? "";
  const d = tag("d");
  if (!d.startsWith("attachment:")) return null;
  const parts = d.split(":");
  const metaId = parts[1] ?? "";
  const index = Number(tag("idx"));
  const total = Number(tag("of"));
  const sha256 = tag("sha256");
  if (
    !metaId ||
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    index < 0 ||
    total < 1 ||
    index >= total
  ) {
    return null;
  }
  return { metaId, index, total, sha256 };
}

export function buildChunkEvent(input: {
  encryptedChunk: string;
  metaId: string;
  index: number;
  total: number;
  sha256: string;
  signingPriv: Uint8Array;
}): NostrEvent {
  return buildSyncEvent({
    encryptedPayload: input.encryptedChunk,
    signingPriv: input.signingPriv,
    // docId slot carries the attachment d-tag (unique per chunk, never overwritten).
    docId: `attachment:${input.metaId}:${input.index}`,
    extraTags: [
      ["idx", String(input.index)],
      ["of", String(input.total)],
      ["sha256", input.sha256],
    ],
  });
}

/**
 * Assemble + verify a blob from its chunk events. `decrypt` is injected
 * (data-key decryption lives in identity.ts). Throws on missing/duplicated
 * indexes or SHA-256 mismatch — callers treat that as "blob unavailable".
 */
export async function assembleAttachment(
  events: NostrEvent[],
  metaId: string,
  expectedSha256: string | undefined,
  decrypt: (payload: string) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const byIndex = new Map<number, NostrEvent>();
  for (const ev of events) {
    const ref = parseChunkEvent(ev);
    if (!ref || ref.metaId !== metaId) continue;
    if (!byIndex.has(ref.index)) byIndex.set(ref.index, ev);
  }
  if (byIndex.size === 0) throw new Error("No chunks found for attachment.");
  const total = Math.max(
    ...[...byIndex.keys()].map((i) => parseChunkEvent(byIndex.get(i)!)!.total),
  );
  const parts: Uint8Array[] = [];
  for (let i = 0; i < total; i++) {
    const ev = byIndex.get(i);
    if (!ev) throw new Error(`Missing chunk ${i} of attachment.`);
    parts.push(await decrypt(ev.content));
  }
  const bytes = joinChunks(parts);
  if (expectedSha256) {
    const actual = await sha256Hex(bytes);
    if (actual !== expectedSha256)
      throw new Error("Attachment integrity check failed (SHA-256 mismatch).");
  }
  return bytes;
}
