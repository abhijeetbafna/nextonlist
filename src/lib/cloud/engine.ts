// Cloud backup engine: provider-independent orchestration over the adapters
// in this folder. Responsibilities: OAuth connect (popup + PKCE, tokens
// encrypted at rest with the account data key), versioned encrypted uploads
// with manifest sidecars + pruning, integrity-checked restore with preview
// and conflict detection, and debounced automatic backups. Cloud backup is
// deliberately separate from Nostr sync — neither replaces the other, and
// neither shares credentials or storage. See docs/CLOUD_BACKUP.md.

import { kvDel, kvGet, kvSet } from "../local-db";
import {
  decryptWithDataKey,
  encryptWithDataKey,
  getDeviceId,
  getDevicePubkeyHex,
} from "../identity/identity";
import {
  createBackupV2,
  importBackup,
  importBackupReplace,
  previewBackup,
  type AnyBackupFile,
  type BackupPreview,
  type ImportResult,
} from "../backup";
import { docSnapshot, getHeads } from "../sync/doc";
import { addDocChangeListener, loadDoc } from "../sync/store";
import { googleDriveProvider } from "./google";
import { oneDriveProvider } from "./onedrive";
import { dropboxProvider } from "./dropbox";
import { createPkcePair, createState, sha256Hex } from "./oauth";
import {
  backupFileName,
  manifestName,
  MAX_CLOUD_VERSIONS,
  type CloudBackupInfo,
  type CloudProvider,
  type CloudProviderId,
  type TokenSet,
} from "./types";

export const PROVIDERS: Record<CloudProviderId, CloudProvider> = {
  "google-drive": googleDriveProvider,
  onedrive: oneDriveProvider,
  dropbox: dropboxProvider,
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as CloudProviderId[];

export function getProvider(id: CloudProviderId): CloudProvider {
  return PROVIDERS[id];
}

export function cloudCallbackUrl(): string {
  return `${window.location.origin}/cloud-callback`;
}

/* ---------------- settings + config records ---------------- */

export interface CloudSettings {
  autoEnabled: boolean;
  includeAttachments: boolean;
  /** Preferred provider for automatic backups (last successfully used). */
  providerId: CloudProviderId | null;
}

const SETTINGS_KEY = "cloud-backup-settings-v1";
const GENERATION_KEY = "cloud-backup-generation-v1";

export async function getCloudSettings(): Promise<CloudSettings> {
  const saved = await kvGet<CloudSettings>(SETTINGS_KEY);
  return {
    autoEnabled: saved?.autoEnabled ?? false,
    includeAttachments: saved?.includeAttachments ?? true,
    providerId: saved?.providerId ?? null,
  };
}

export async function setCloudSettings(patch: Partial<CloudSettings>): Promise<CloudSettings> {
  const next = { ...(await getCloudSettings()), ...patch };
  await kvSet(SETTINGS_KEY, next);
  return next;
}

interface ClientConfig {
  clientId: string;
}

const clientKey = (id: CloudProviderId) => `cloud-client-${id}`;
const tokenKey = (id: CloudProviderId) => `cloud-token-${id}`;
const statusKey = (id: CloudProviderId) => `cloud-status-${id}`;
const headsKey = (id: CloudProviderId) => `cloud-last-heads-${id}`;

export async function getClientId(id: CloudProviderId): Promise<string> {
  return (await kvGet<ClientConfig>(clientKey(id)))?.clientId ?? "";
}

export async function setClientId(id: CloudProviderId, clientId: string): Promise<void> {
  const trimmed = clientId.trim();
  if (trimmed) await kvSet(clientKey(id), { clientId: trimmed });
  else await kvDel(clientKey(id));
}

export interface ProviderStatus {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  accountLabel: string | null;
  lastBackupAt: string | null;
  lastStatus: "idle" | "ok" | "error";
  lastError: string | null;
}

interface StoredToken extends TokenSet {
  accountLabel?: string;
}

interface StatusRecord {
  lastBackupAt: string | null;
  lastStatus: "idle" | "ok" | "error";
  lastError: string | null;
}

async function getStatusRecord(id: CloudProviderId): Promise<StatusRecord> {
  return (
    (await kvGet<StatusRecord>(statusKey(id))) ?? {
      lastBackupAt: null,
      lastStatus: "idle",
      lastError: null,
    }
  );
}

async function setStatusRecord(id: CloudProviderId, patch: Partial<StatusRecord>): Promise<void> {
  await kvSet(statusKey(id), { ...(await getStatusRecord(id)), ...patch });
}

/* ---------------- token custody (encrypted at rest) ---------------- */

async function decryptToken(id: CloudProviderId): Promise<StoredToken | null> {
  const raw = await kvGet<string>(tokenKey(id));
  if (!raw) return null;
  try {
    const plain = JSON.parse(
      new TextDecoder().decode(await decryptWithDataKey(raw)),
    ) as StoredToken;
    if (!plain.accessToken || typeof plain.expiresAt !== "number") return null;
    return plain;
  } catch {
    return null;
  }
}

/** Persist a freshly obtained token set (called from the OAuth popup handler). */
export async function saveTokenSet(id: CloudProviderId, token: TokenSet): Promise<string> {
  const provider = getProvider(id);
  const account = await provider.validateToken(token.accessToken);
  const stored: StoredToken = { ...token, accountLabel: account.label };
  const encrypted = await encryptWithDataKey(new TextEncoder().encode(JSON.stringify(stored)));
  await kvSet(tokenKey(id), encrypted);
  await setStatusRecord(id, { lastStatus: "idle", lastError: null });
  return account.label;
}

async function usableToken(provider: CloudProvider): Promise<StoredToken | null> {
  const stored = await decryptToken(provider.id);
  if (!stored) return null;
  if (stored.expiresAt > Date.now() + 60_000) return stored;
  // Expired: refresh when possible (OneDrive/Dropbox offline access).
  if (stored.refreshToken && provider.refreshToken) {
    const clientId = await getClientId(provider.id);
    if (!clientId) return null;
    try {
      const refreshed = await provider.refreshToken({
        clientId,
        refreshToken: stored.refreshToken,
      });
      const next: StoredToken = { ...refreshed, accountLabel: stored.accountLabel };
      await kvSet(
        tokenKey(provider.id),
        await encryptWithDataKey(new TextEncoder().encode(JSON.stringify(next))),
      );
      return next;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getProviderStatus(id: CloudProviderId): Promise<ProviderStatus> {
  const [clientId, stored, record] = await Promise.all([
    getClientId(id),
    decryptToken(id),
    getStatusRecord(id),
  ]);
  const usable = !!stored && (stored.expiresAt > Date.now() + 60_000 || !!stored.refreshToken);
  return {
    configured: !!clientId,
    connected: usable,
    needsReconnect: !!stored && !usable,
    accountLabel: stored?.accountLabel ?? null,
    lastBackupAt: record.lastBackupAt,
    lastStatus: record.lastStatus,
    lastError: record.lastError,
  };
}

export async function disconnectProvider(id: CloudProviderId): Promise<void> {
  await kvDel(tokenKey(id));
  await kvDel(headsKey(id));
  await setStatusRecord(id, { lastStatus: "idle", lastError: null });
}

/* ---------------- OAuth connect (popup) ---------------- */

const PENDING_KEY = "cloud-oauth-pending-v1";
const POPUP_MESSAGE_TYPE = "nextonlist-cloud-token";

interface PendingOAuth {
  providerId: CloudProviderId;
  state: string;
  verifier: string;
  createdAt: number;
}

export async function connectProvider(id: CloudProviderId): Promise<string> {
  const provider = getProvider(id);
  const clientId = await getClientId(id);
  if (!clientId) {
    throw new Error(`Add your ${provider.clientIdLabel} first (see setup steps below).`);
  }
  const state = createState();
  const { verifier, challenge } = provider.implicitTokenFlow
    ? { verifier: "", challenge: "" }
    : await createPkcePair();
  const pending: PendingOAuth = { providerId: id, state, verifier, createdAt: Date.now() };
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));

  const url = provider.buildAuthorizeUrl({
    clientId,
    redirectUri: cloudCallbackUrl(),
    state,
    codeChallenge: challenge || undefined,
  });
  const popup = window.open(url, "nextonlist-cloud-auth", "width=520,height=640");
  if (!popup) {
    throw new Error("Popup blocked — allow popups for this site, then connect again.");
  }

  return new Promise<string>((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(poll);
      window.clearTimeout(timer);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        providerId?: string;
        tokenSet?: TokenSet;
        error?: string;
      } | null;
      if (!data || data.type !== POPUP_MESSAGE_TYPE || data.providerId !== id) return;
      cleanup();
      if (data.error || !data.tokenSet) {
        reject(new Error(data.error || "Provider sign-in was cancelled."));
        return;
      }
      void saveTokenSet(id, data.tokenSet).then(resolve, reject);
    };
    const poll = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error("Sign-in window closed before completing."));
      }
    }, 600);
    const timer = window.setTimeout(
      () => {
        cleanup();
        reject(new Error("Sign-in timed out. Please try connecting again."));
      },
      5 * 60 * 1000,
    );
    window.addEventListener("message", onMessage);
  });
}

/* ---------------- backup / restore operations ---------------- */

let backupInFlight: Promise<CloudBackupInfo> | null = null;

async function nextGeneration(): Promise<number> {
  const gen = ((await kvGet<number>(GENERATION_KEY)) ?? 0) + 1;
  await kvSet(GENERATION_KEY, gen);
  return gen;
}

export async function createCloudBackup(id: CloudProviderId): Promise<CloudBackupInfo> {
  // Single-flight: concurrent triggers share one upload.
  if (backupInFlight) return backupInFlight;
  backupInFlight = doCreateCloudBackup(id).finally(() => {
    backupInFlight = null;
  });
  return backupInFlight;
}

async function doCreateCloudBackup(id: CloudProviderId): Promise<CloudBackupInfo> {
  const provider = getProvider(id);
  const token = await usableToken(provider);
  if (!token) {
    throw new Error(
      `Not connected to ${provider.name}. Connect it (or reconnect if your session expired).`,
    );
  }
  const settings = await getCloudSettings();
  const generation = await nextGeneration();
  const file = await createBackupV2({
    generation,
    includeAttachments: settings.includeAttachments,
  });
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  const sha256 = await sha256Hex(bytes);
  const name = backupFileName(file.exportedAt, generation);
  const doc = await loadDoc();

  try {
    const fileId = await provider.upload(token.accessToken, name, bytes);
    const info: CloudBackupInfo = {
      id: fileId,
      name,
      createdAt: file.exportedAt,
      generation,
      sizeBytes: bytes.length,
      sha256,
      includesAttachments: file.includesAttachments,
      deviceId: getDeviceId() ?? getDevicePubkeyHex() ?? "",
      heads: await getHeads(doc),
    };
    // Manifest last: its presence marks the backup as complete (commit marker).
    await provider.upload(
      token.accessToken,
      manifestName(name),
      new TextEncoder().encode(JSON.stringify(info)),
    );
    await kvSet(headsKey(id), info.heads);
    await setCloudSettings({ providerId: id });
    await setStatusRecord(id, {
      lastBackupAt: file.exportedAt,
      lastStatus: "ok",
      lastError: null,
    });
    await pruneCloudBackups(provider, token.accessToken);
    return info;
  } catch (err) {
    await setStatusRecord(id, {
      lastStatus: "error",
      lastError: err instanceof Error ? err.message : "Backup failed.",
    });
    throw err;
  }
}

async function pruneCloudBackups(provider: CloudProvider, accessToken: string): Promise<void> {
  try {
    const all = await provider.listBackups(accessToken);
    const stale = all.slice(MAX_CLOUD_VERSIONS);
    for (const info of stale) {
      await provider.deleteBackup(accessToken, info.id).catch(() => {});
      if (info.manifestId)
        await provider.deleteBackup(accessToken, info.manifestId).catch(() => {});
    }
  } catch {
    // Pruning is best-effort; versions remain listed for manual cleanup.
  }
}

export async function listCloudBackups(id: CloudProviderId): Promise<CloudBackupInfo[]> {
  const provider = getProvider(id);
  const token = await usableToken(provider);
  if (!token) throw new Error(`Not connected to ${provider.name}.`);
  return provider.listBackups(token.accessToken);
}

export interface CloudRestorePreview {
  info: CloudBackupInfo;
  preview: BackupPreview;
  /** Local data also changed since the last backup — merge is recommended. */
  conflict: boolean;
  localTaskCount: number;
}

/** Download + integrity-check + decrypt-preview a cloud backup. No writes. */
export async function downloadAndPreview(
  id: CloudProviderId,
  info: CloudBackupInfo,
): Promise<{ file: AnyBackupFile; preview: CloudRestorePreview }> {
  const provider = getProvider(id);
  const token = await usableToken(provider);
  if (!token) throw new Error(`Not connected to ${provider.name}.`);
  const bytes = await provider.download(token.accessToken, info.id);
  const actual = await sha256Hex(bytes);
  if (actual !== info.sha256) {
    throw new Error("Backup integrity check failed (SHA-256 mismatch). Nothing was restored.");
  }
  let file: AnyBackupFile;
  try {
    file = JSON.parse(new TextDecoder().decode(bytes)) as AnyBackupFile;
  } catch {
    throw new Error("Backup file is corrupted (not valid JSON). Nothing was restored.");
  }
  const summary = await previewBackup(file);
  const localDoc = await loadDoc();
  const localHeads = await getHeads(localDoc);
  const lastHeads = await kvGet<string[]>(headsKey(id));
  const sorted = (xs: string[]) => JSON.stringify([...xs].sort());
  const localChanged = !!lastHeads && sorted(lastHeads) !== sorted(localHeads);
  const sameHeads = summary.docHeads.length > 0 && sorted(summary.docHeads) === sorted(localHeads);
  return {
    file,
    preview: {
      info,
      preview: summary,
      conflict: localChanged && !sameHeads,
      localTaskCount: Object.keys(docSnapshot(localDoc).tasks).length,
    },
  };
}

export async function applyCloudRestore(
  id: CloudProviderId,
  file: AnyBackupFile,
  mode: "merge" | "replace",
): Promise<ImportResult> {
  const result = mode === "replace" ? await importBackupReplace(file) : await importBackup(file);
  await kvSet(headsKey(id), await getHeads(await loadDoc()));
  return result;
}

/* ---------------- automatic backup ---------------- */

let autoTimer: ReturnType<typeof setTimeout> | undefined;
let autoInitDone = false;
let lastAutoAttemptAt = 0;

async function runAutoBackup(reason: string): Promise<void> {
  const settings = await getCloudSettings();
  if (!settings.autoEnabled) return;
  const now = Date.now();
  // Avoid repeat uploads for unchanged work within a short window; the
  // startup/online triggers bypass only when heads actually changed.
  if (now - lastAutoAttemptAt < 60_000 && reason !== "startup") return;
  lastAutoAttemptAt = now;

  const candidates: CloudProviderId[] = settings.providerId
    ? [settings.providerId, ...PROVIDER_IDS.filter((p) => p !== settings.providerId)]
    : PROVIDER_IDS;
  for (const pid of candidates) {
    const status = await getProviderStatus(pid);
    if (!status.connected) continue;
    const localHeads = await getHeads(await loadDoc());
    const lastHeads = await kvGet<string[]>(headsKey(pid));
    const sorted = (xs: string[]) => JSON.stringify([...xs].sort());
    if (lastHeads && sorted(lastHeads) === sorted(localHeads)) return; // unchanged
    try {
      await createCloudBackup(pid);
      return;
    } catch {
      // Try the next connected provider; status record keeps the error.
    }
  }
}

function scheduleAutoBackup(): void {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => void runAutoBackup("changes"), 90_000);
}

/** Wire auto-backup triggers. Call once after unlock (idempotent). */
export function initCloudAutoBackup(): void {
  if (autoInitDone || typeof window === "undefined") return;
  autoInitDone = true;
  addDocChangeListener(scheduleAutoBackup);
  window.addEventListener("online", () => void runAutoBackup("online"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void runAutoBackup("active");
  });
  void runAutoBackup("startup");
}
