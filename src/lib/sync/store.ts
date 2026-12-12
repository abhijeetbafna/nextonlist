// Runtime holder for the Automerge document: loads/persists the encoded doc
// snapshot in IndexedDB and fans out change notifications to the sync layer.
// UI hooks read plain snapshots via getDocSnapshot(); all writes go through mutate().

import { kvDel, kvGet, kvSet } from "../local-db";
import {
  changeDoc,
  createDoc,
  decodeDoc,
  docSnapshot,
  encodeDoc,
  mergeDocs,
  type DocHandle,
  type LocalDoc,
} from "./doc";

const DOC_KEY = "automerge-doc-v1";

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let current: DocHandle | undefined;
let loading: Promise<DocHandle> | undefined;
const changeListeners = new Set<() => void>();

/** Registered by the sync layer (avoids a store↔sync import cycle). Replaces all listeners. */
export function setDocChangeListener(fn: (() => void) | undefined): void {
  changeListeners.clear();
  if (fn) changeListeners.add(fn);
}

/** Add an extra change listener (e.g. cloud auto-backup). Returns an unsubscribe fn. */
export function addDocChangeListener(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function notifyChanged(): void {
  for (const fn of changeListeners) fn();
}

export async function loadDoc(): Promise<DocHandle> {
  if (current) return current;
  if (!loading) {
    loading = (async () => {
      const stored = await kvGet<string>(DOC_KEY);
      let needsPersist = false;
      if (!stored) {
        current = await createDoc();
        needsPersist = true;
      } else {
        try {
          current = await decodeDoc(b64ToBytes(stored));
          // Decoded straight from storage: re-saving (full Automerge encode +
          // merge-with-stored) would be pure latency on every unlock.
        } catch (err) {
          // Corrupt snapshot must not brick the app (audit C-2): quarantine the
          // bytes for manual recovery and start from a fresh doc.
          console.error("Local doc snapshot is corrupt; quarantining and starting fresh.", err);
          await kvSet(`automerge-doc-corrupt-${Date.now()}`, stored);
          current = await createDoc();
          needsPersist = true;
        }
      }
      if (needsPersist) await persist();
      return current;
    })();
  }
  return loading;
}

async function persist(): Promise<void> {
  if (!current) return;
  const write = async () => {
    if (!current) return;
    // Merge-before-persist (audit C-3): another tab may have written since we
    // loaded. CRDT-merge its snapshot with ours instead of overwriting it.
    const stored = await kvGet<string>(DOC_KEY);
    if (stored) {
      try {
        const storedDoc = await decodeDoc(b64ToBytes(stored));
        current = await mergeDocs(current, storedDoc);
      } catch {
        // Stored bytes corrupt; our in-memory doc wins and overwrites below.
      }
    }
    await kvSet(DOC_KEY, bytesToB64(await encodeDoc(current)));
  };
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request("nextonlist-doc-persist", { mode: "exclusive" }, write);
  } else {
    await write();
  }
}

/** Plain snapshot for reads. Call after `await loadDoc()` (hooks do this in queryFn). */
export function getDocSnapshot(): LocalDoc {
  if (!current) throw new Error("Local doc not loaded yet");
  return docSnapshot(current);
}

export function getDocHandle(): DocHandle | undefined {
  return current;
}

export async function mutateDoc(
  message: string,
  mutator: (draft: LocalDoc) => void,
): Promise<LocalDoc> {
  const doc = await loadDoc();
  current = await changeDoc(doc, message, mutator);
  await persist();
  notifyChanged();
  return docSnapshot(current);
}

export async function replaceDoc(doc: DocHandle): Promise<LocalDoc> {
  current = doc;
  await persist();
  notifyChanged();
  return docSnapshot(current);
}

/**
 * Exact replacement for explicit user-confirmed restore: writes the given doc
 * verbatim instead of merge-on-persist (which would resurrect replaced-away
 * records from the stored snapshot). Other open tabs may re-merge their older
 * in-memory doc on their next write — close other tabs before a replace.
 */
export async function replaceDocExact(doc: DocHandle): Promise<LocalDoc> {
  current = doc;
  const write = async () => {
    if (!current) return;
    await kvSet(DOC_KEY, bytesToB64(await encodeDoc(current)));
  };
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request("nextonlist-doc-persist", { mode: "exclusive" }, write);
  } else {
    await write();
  }
  notifyChanged();
  return docSnapshot(current);
}

export async function exportDocBytes(): Promise<Uint8Array> {
  const doc = await loadDoc();
  return encodeDoc(doc);
}

/** Drop the in-memory doc (identity lock / account switch). Persisted bytes stay on device. */
export function unloadDoc(): void {
  current = undefined;
  loading = undefined;
}

/**
 * Seed profile + default buckets for a fresh identity (parity with the old
 * Supabase handle_new_user trigger). Idempotent: only seeds an empty profile.
 */
export async function ensureSeeded(
  userId: string,
  email: string,
  displayName?: string,
): Promise<void> {
  const snap = docSnapshot(await loadDoc());
  if (snap.profile && snap.profile.id !== userId) {
    // A different account's doc lives on this device (audit M-2): quarantine
    // it and start fresh instead of mixing accounts.
    console.error("Local doc belongs to a different account; quarantining and reseeding.");
    await kvSet(
      `automerge-doc-foreign-${Date.now()}`,
      bytesToB64(await encodeDoc(await loadDoc())),
    );
    await kvDel(DOC_KEY);
    unloadDoc();
    await loadDoc();
  } else if (snap.profile) {
    return;
  }
  const now = new Date().toISOString();
  await mutateDoc("seed profile", (d) => {
    // Doc id is stable per account (the pubkey): every device of the same
    // account must publish/fetch the same Nostr `d` tag.
    d.meta.docId = userId;
    d.profile = {
      id: userId,
      display_name: displayName?.trim() || email.split("@")[0] || null,
      avatar_url: null,
      timezone: "UTC",
      theme: "system",
      week_start: 1,
      urgency_hours: 24,
    };
    const suffix = crypto.randomUUID().slice(0, 8);
    d.buckets[`b-personal-${suffix}`] = {
      id: `b-personal-${suffix}`,
      user_id: userId,
      name: "Personal",
      icon: "🏠",
      color: "#6d3fe0",
      description: null,
      position: 0,
      archived: false,
      created_at: now,
    };
    d.buckets[`b-work-${suffix}`] = {
      id: `b-work-${suffix}`,
      user_id: userId,
      name: "Work",
      icon: "💼",
      color: "#10b981",
      description: null,
      position: 1,
      archived: false,
      created_at: now,
    };
  });
}
