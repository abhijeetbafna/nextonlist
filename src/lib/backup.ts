// Encrypted backup export/import (audit H-7). A backup is a single JSON file
// whose payload is encrypted with the account data key, so the file is safe to
// store anywhere. Import *merges* into the current document (never replaces),
// and blobs are only written when absent — importing can never silently
// overwrite local data.

import { blobGet, blobPut } from "./local-db";
import { decryptWithDataKey, encryptWithDataKey } from "./identity/identity";
import { decodeDoc, docSnapshot, mergeDocs } from "./sync/doc";
import { exportDocBytes, loadDoc, replaceDoc } from "./sync/store";

export const BACKUP_FORMAT = "nextonlist-backup-v1";
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  /** data-key encrypted payload (v1.<nonce>.<ct>) */
  payload: string;
}

interface BackupPlaintext {
  format: typeof BACKUP_FORMAT;
  docB64: string;
  blobs: Record<string, string>; // file_path -> base64 bytes
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function createBackup(): Promise<BackupFile> {
  const doc = docSnapshot(await loadDoc());
  const blobs: Record<string, string> = {};
  for (const meta of Object.values(doc.attachments)) {
    const data = await blobGet(meta.file_path);
    if (data) blobs[meta.file_path] = toB64(new Uint8Array(data));
  }
  const plain: BackupPlaintext = {
    format: BACKUP_FORMAT,
    docB64: toB64(await exportDocBytes()),
    blobs,
  };
  return {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    payload: await encryptWithDataKey(new TextEncoder().encode(JSON.stringify(plain))),
  };
}

export interface ImportResult {
  blobsRestored: number;
  blobsSkipped: number;
}

export async function importBackup(file: BackupFile): Promise<ImportResult> {
  if (file.format !== BACKUP_FORMAT || typeof file.payload !== "string") {
    throw new Error("That file isn't a NextOnList backup.");
  }
  if (file.payload.length > MAX_BACKUP_BYTES) throw new Error("Backup file is too large.");
  const plain = JSON.parse(
    new TextDecoder().decode(await decryptWithDataKey(file.payload)),
  ) as BackupPlaintext;
  if (
    plain.format !== BACKUP_FORMAT ||
    typeof plain.docB64 !== "string" ||
    typeof plain.blobs !== "object"
  ) {
    throw new Error("Backup payload is invalid or from a different account.");
  }
  const backupDoc = await decodeDoc(fromB64(plain.docB64));
  const merged = await mergeDocs(await loadDoc(), backupDoc);
  await replaceDoc(merged);

  let blobsRestored = 0;
  let blobsSkipped = 0;
  for (const [path, b64] of Object.entries(plain.blobs)) {
    if (await blobGet(path)) {
      blobsSkipped++;
      continue;
    }
    const bytes = fromB64(b64);
    await blobPut(path, bytes.buffer as ArrayBuffer);
    blobsRestored++;
  }
  return { blobsRestored, blobsSkipped };
}
