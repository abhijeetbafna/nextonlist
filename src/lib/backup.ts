// Encrypted backup export/import (audit H-7) + cloud backup payloads (v2).
// A backup is a single JSON file whose payload is encrypted with the account
// data key, so the file is safe to store anywhere — including third-party
// cloud drives. Merge import can never silently overwrite local data; the
// explicit replace path (cloud restore) verifies the backup belongs to this
// account before swapping the document. See docs/CLOUD_BACKUP.md.

import { blobGet, blobPut } from "./local-db";
import { decryptWithDataKey, encryptWithDataKey } from "./identity/identity";
import { decodeDoc, docSnapshot, getHeads, mergeDocs } from "./sync/doc";
import { exportDocBytes, loadDoc, replaceDoc, replaceDocExact } from "./sync/store";

export const BACKUP_FORMAT = "nextonlist-backup-v1";
export const BACKUP_FORMAT_V2 = "nextonlist-backup-v2";
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  /** data-key encrypted payload */
  payload: string;
}

export interface BackupFileV2 {
  format: typeof BACKUP_FORMAT_V2;
  exportedAt: string;
  /** Monotonic generation assigned by the creator (cloud conflict detection). */
  generation: number;
  includesAttachments: boolean;
  /** data-key encrypted payload */
  payload: string;
}

export type AnyBackupFile = BackupFile | BackupFileV2;

interface BackupPlaintextV1 {
  format: typeof BACKUP_FORMAT;
  docB64: string;
  blobs: Record<string, string>; // file_path -> base64 bytes
}

interface BackupPlaintextV2 {
  format: typeof BACKUP_FORMAT_V2;
  exportedAt: string;
  generation: number;
  includesAttachments: boolean;
  docHeads: string[];
  docB64: string;
  blobs: Record<string, string>;
}

type AnyPlaintext = BackupPlaintextV1 | BackupPlaintextV2;

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function collectBlobs(includeAttachments: boolean): Promise<Record<string, string>> {
  const blobs: Record<string, string> = {};
  if (!includeAttachments) return blobs;
  const doc = docSnapshot(await loadDoc());
  for (const meta of Object.values(doc.attachments)) {
    const data = await blobGet(meta.file_path);
    if (data) blobs[meta.file_path] = toB64(new Uint8Array(data));
  }
  return blobs;
}

export async function createBackup(): Promise<BackupFile> {
  const plain: BackupPlaintextV1 = {
    format: BACKUP_FORMAT,
    docB64: toB64(await exportDocBytes()),
    blobs: await collectBlobs(true),
  };
  return {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    payload: await encryptWithDataKey(new TextEncoder().encode(JSON.stringify(plain))),
  };
}

export async function createBackupV2(input: {
  generation: number;
  includeAttachments: boolean;
}): Promise<BackupFileV2> {
  const doc = await loadDoc();
  const plain: BackupPlaintextV2 = {
    format: BACKUP_FORMAT_V2,
    exportedAt: new Date().toISOString(),
    generation: input.generation,
    includesAttachments: input.includeAttachments,
    docHeads: await getHeads(doc),
    docB64: toB64(await exportDocBytes()),
    blobs: await collectBlobs(input.includeAttachments),
  };
  return {
    format: BACKUP_FORMAT_V2,
    exportedAt: plain.exportedAt,
    generation: input.generation,
    includesAttachments: input.includeAttachments,
    payload: await encryptWithDataKey(new TextEncoder().encode(JSON.stringify(plain))),
  };
}

async function decryptBackup(file: AnyBackupFile): Promise<AnyPlaintext> {
  if (file.format !== BACKUP_FORMAT && file.format !== BACKUP_FORMAT_V2) {
    throw new Error("That file isn't a NextOnList backup.");
  }
  if (typeof file.payload !== "string" || file.payload.length > MAX_BACKUP_BYTES) {
    throw new Error("Backup file is invalid or too large.");
  }
  const plain = JSON.parse(
    new TextDecoder().decode(await decryptWithDataKey(file.payload)),
  ) as AnyPlaintext;
  if (
    (plain.format !== BACKUP_FORMAT && plain.format !== BACKUP_FORMAT_V2) ||
    typeof plain.docB64 !== "string" ||
    typeof plain.blobs !== "object" ||
    plain.blobs === null
  ) {
    throw new Error("Backup payload is invalid or from a different account.");
  }
  return plain;
}

export interface BackupPreview {
  format: string;
  exportedAt: string;
  generation: number | null;
  includesAttachments: boolean;
  taskCount: number;
  attachmentCount: number;
  blobCount: number;
  docHeads: string[];
}

/** Decrypt + summarize a backup without touching local data (restore preview). */
export async function previewBackup(file: AnyBackupFile): Promise<BackupPreview> {
  const plain = await decryptBackup(file);
  const snap = docSnapshot(await decodeDoc(fromB64(plain.docB64)));
  const v2 = plain.format === BACKUP_FORMAT_V2 ? (plain as BackupPlaintextV2) : null;
  return {
    format: plain.format,
    exportedAt: v2?.exportedAt ?? file.exportedAt,
    generation: v2?.generation ?? null,
    includesAttachments: v2 ? v2.includesAttachments : true,
    taskCount: Object.keys(snap.tasks).length,
    attachmentCount: Object.keys(snap.attachments).length,
    blobCount: Object.keys(plain.blobs).length,
    docHeads: v2?.docHeads ?? [],
  };
}

export interface ImportResult {
  blobsRestored: number;
  blobsSkipped: number;
}

async function restoreBlobs(
  blobs: Record<string, string>,
  overwrite: boolean,
): Promise<ImportResult> {
  let blobsRestored = 0;
  let blobsSkipped = 0;
  for (const [path, b64] of Object.entries(blobs)) {
    if (!overwrite && (await blobGet(path))) {
      blobsSkipped++;
      continue;
    }
    const bytes = fromB64(b64);
    await blobPut(path, bytes.buffer as ArrayBuffer);
    blobsRestored++;
  }
  return { blobsRestored, blobsSkipped };
}

/** Merge a backup into the current document (never discards local changes). */
export async function importBackup(file: AnyBackupFile): Promise<ImportResult> {
  const plain = await decryptBackup(file);
  const backupDoc = await decodeDoc(fromB64(plain.docB64));
  const merged = await mergeDocs(await loadDoc(), backupDoc);
  await replaceDoc(merged);
  return restoreBlobs(plain.blobs, false);
}

/**
 * Explicit-replacement restore (cloud UI requires a deliberate confirm).
 * Refuses backups whose document belongs to a different account.
 */
export async function importBackupReplace(file: AnyBackupFile): Promise<ImportResult> {
  const plain = await decryptBackup(file);
  const backupDoc = await decodeDoc(fromB64(plain.docB64));
  const backupSnap = docSnapshot(backupDoc);
  const localSnap = docSnapshot(await loadDoc());
  const backupOwner = backupSnap.profile?.id ?? backupSnap.meta.docId;
  const localOwner = localSnap.profile?.id ?? localSnap.meta.docId;
  if (backupOwner !== localOwner) {
    throw new Error("Backup belongs to a different account — refusing to replace local data.");
  }
  await replaceDocExact(backupDoc);
  return restoreBlobs(plain.blobs, true);
}
