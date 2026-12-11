// Minimal IndexedDB layer (primary local storage, spec §2.2).
// Falls back to an in-memory store when IndexedDB is unavailable (SSR, tests).

const DB_NAME = "nextonlist-local";
const DB_VERSION = 1;

const memoryKv = new Map<string, unknown>();
const memoryBlobs = new Map<string, ArrayBuffer>();

let dbPromise: Promise<IDBDatabase | null> | undefined;

// False when writes are landing in the in-memory fallback (no IndexedDB,
// blocked open, or write failure). Callers must never present fallback
// storage as durable persistence (audit H-6).
let durable = typeof indexedDB !== "undefined";

export function isDurableStorage(): boolean {
  return durable;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("attachmentBlobs"))
          db.createObjectStore("attachmentBlobs");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        durable = false;
        resolve(null);
      };
      req.onblocked = () => {
        durable = false;
        resolve(null);
      };
    });
  }
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        if (!db) return reject(new Error("IndexedDB unavailable"));
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") return memoryKv.get(key) as T | undefined;
  try {
    return (await tx<unknown>("kv", "readonly", (s) => s.get(key))) as T | undefined;
  } catch {
    durable = false;
    return memoryKv.get(key) as T | undefined;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  if (typeof indexedDB === "undefined") {
    memoryKv.set(key, value);
    return;
  }
  try {
    await tx("kv", "readwrite", (s) => s.put(value, key));
  } catch (err) {
    durable = false;
    // Quota exhaustion must surface, not silently degrade to memory-only
    // storage (data would vanish on reload while the UI claims success).
    // Callers (doc persist, vault write, sync) propagate this to their
    // error states/toasts; freeing space and retrying recovers.
    if (err instanceof DOMException && err.name === "QuotaExceededError") throw err;
    memoryKv.set(key, value);
  }
}

export async function kvDel(key: string): Promise<void> {
  memoryKv.delete(key);
  if (typeof indexedDB === "undefined") return;
  try {
    await tx("kv", "readwrite", (s) => s.delete(key));
  } catch {
    /* memory fallback already applied */
  }
}

export async function blobPut(path: string, data: ArrayBuffer): Promise<void> {
  if (typeof indexedDB === "undefined") {
    memoryBlobs.set(path, data);
    return;
  }
  try {
    await tx("attachmentBlobs", "readwrite", (s) => s.put(data, path));
  } catch (err) {
    durable = false;
    if (err instanceof DOMException && err.name === "QuotaExceededError") throw err;
    memoryBlobs.set(path, data);
  }
}

export async function blobGet(path: string): Promise<ArrayBuffer | undefined> {
  if (typeof indexedDB === "undefined") return memoryBlobs.get(path);
  try {
    return (
      (await tx<ArrayBuffer | undefined>("attachmentBlobs", "readonly", (s) => s.get(path))) ??
      undefined
    );
  } catch {
    return memoryBlobs.get(path);
  }
}

export async function blobDel(path: string): Promise<void> {
  memoryBlobs.delete(path);
  if (typeof indexedDB === "undefined") return;
  try {
    await tx("attachmentBlobs", "readwrite", (s) => s.delete(path));
  } catch {
    /* ignore */
  }
}

/** Delete the entire local database (account-erasure path). Irreversible. */
export async function deleteDatabaseAll(): Promise<void> {
  memoryKv.clear();
  memoryBlobs.clear();
  dbPromise = undefined;
  if (typeof indexedDB === "undefined") return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

/** Test/SSR helper: wipe the in-memory fallback. */
export function memoryDbReset(): void {
  memoryKv.clear();
  memoryBlobs.clear();
  dbPromise = undefined;
  durable = typeof indexedDB !== "undefined";
}
