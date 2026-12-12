// Automerge document engine (spec §2.4).
// One document per account holds all syncable app data as CRDT maps keyed by
// record id, so concurrent offline edits merge instead of overwriting.
// Attachment *bytes* are deliberately not in the doc (they stay in IndexedDB
// blobs); only attachment metadata rows sync.
//
// The Automerge runtime is loaded lazily (dynamic import): its Node entry
// reads a .wasm file from disk, which Nitro's server bundle cannot resolve.
// All doc operations happen in the browser, so SSR never triggers the load.

import type * as Automerge from "@automerge/automerge";
import type { Attachment, Bucket, Habit, HabitLog, Label, Task, AppNotification } from "../types";

export type StoredTask = Omit<Task, "labels" | "attachment_count">;

export interface StoredProfile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  timezone: string;
  theme: string;
  week_start: number;
  urgency_hours: number;
}

export interface LocalDoc {
  tasks: Record<string, StoredTask>;
  buckets: Record<string, Bucket>;
  labels: Record<string, Label>;
  taskLabels: Record<string, { task_id: string; label_id: string; user_id: string }>;
  attachments: Record<string, Attachment>;
  habits: Record<string, Habit>;
  habitLogs: Record<string, HabitLog>;
  notifications: Record<string, AppNotification>;
  profile: StoredProfile | null;
  meta: { docId: string; createdAt: string };
}

export type DocHandle = Automerge.Doc<LocalDoc>;
export type Heads = string[];

let automergePromise: Promise<typeof Automerge> | undefined;

async function am(): Promise<typeof Automerge> {
  if (!automergePromise) automergePromise = import("@automerge/automerge");
  return automergePromise;
}

/**
 * Warm the Automerge WASM engine during idle time (e.g. while the user types
 * their password) so unlock/enter-app doesn't pay the full init cost inline.
 */
export async function prefetchDocEngine(): Promise<void> {
  await am();
}

export function taskLabelKey(taskId: string, labelId: string): string {
  return `${taskId}:${labelId}`;
}

export function habitLogKey(habitId: string, date: string): string {
  return `${habitId}:${date}`;
}

export async function createDoc(): Promise<DocHandle> {
  const A = await am();
  let doc = A.init<LocalDoc>();
  doc = A.change(doc, (d) => {
    d.tasks = {};
    d.buckets = {};
    d.labels = {};
    d.taskLabels = {};
    d.attachments = {};
    d.habits = {};
    d.habitLogs = {};
    d.notifications = {};
    d.profile = null;
    d.meta = { docId: crypto.randomUUID(), createdAt: new Date().toISOString() };
  });
  return doc;
}

export async function changeDoc(
  doc: DocHandle,
  message: string,
  mutator: (draft: LocalDoc) => void,
): Promise<DocHandle> {
  const A = await am();
  return A.change(doc, message, mutator);
}

export async function mergeDocs(local: DocHandle, remote: DocHandle): Promise<DocHandle> {
  const A = await am();
  // Round-trip through save/load so neither input is aliased by the result.
  // (Merging a doc with one of its own ancestors can otherwise trip a wasm
  // "recursive use of an object" panic in @automerge/automerge.)
  return A.merge(A.load<LocalDoc>(A.save(local)), A.load<LocalDoc>(A.save(remote)));
}

export async function encodeDoc(doc: DocHandle): Promise<Uint8Array> {
  return (await am()).save(doc);
}

export async function decodeDoc(bytes: Uint8Array): Promise<DocHandle> {
  return (await am()).load<LocalDoc>(bytes);
}

export async function getHeads(doc: DocHandle): Promise<Heads> {
  return [...(await am()).getHeads(doc)];
}

/** Plain-object snapshot for reading (Automerge docs are immutable proxies). */
export function docSnapshot(doc: DocHandle): LocalDoc {
  return JSON.parse(JSON.stringify(doc)) as LocalDoc;
}

/** Changes encoded since the given heads were last seen (for incremental transport).
 *  Framing: repeated [uint32 LE length][encoded change]. */
export async function encodeChangesSince(doc: DocHandle, sinceHeads: Heads): Promise<Uint8Array> {
  const A = await am();
  const changes = A.getChangesSince(doc, sinceHeads as Automerge.Heads);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const encoded of changes) {
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, encoded.length, true);
    parts.push(header, encoded);
    total += 4 + encoded.length;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export async function applyEncodedChanges(doc: DocHandle, bytes: Uint8Array): Promise<DocHandle> {
  const A = await am();
  let current = doc;
  let off = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (off < bytes.length) {
    const len = view.getUint32(off, true);
    off += 4;
    current = A.applyChanges(current, [bytes.slice(off, off + len)])[0];
    off += len;
  }
  return current;
}
