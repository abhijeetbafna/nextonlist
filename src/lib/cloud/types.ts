// Provider-independent cloud backup contracts. Every provider stores the
// *same* encrypted backup file (see backup.ts v2) plus a plaintext manifest
// sidecar with integrity metadata — providers never see plaintext content.
// See docs/CLOUD_BACKUP.md for architecture and per-provider limitations.

export type CloudProviderId = "google-drive" | "onedrive" | "dropbox";

export interface CloudBackupInfo {
  /** Provider-specific file id of the backup payload file. */
  id: string;
  /** Provider identifier of the manifest sidecar file (for pruning). */
  manifestId?: string;
  /** Backup file name (also the manifest name minus ".manifest.json"). */
  name: string;
  createdAt: string;
  generation: number;
  sizeBytes: number;
  /** SHA-256 hex of the encrypted backup file bytes (integrity check). */
  sha256: string;
  includesAttachments: boolean;
  deviceId: string;
  heads: string[];
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // epoch ms
  accountLabel?: string;
}

export interface CloudAccount {
  label: string;
}

export interface CloudProvider {
  id: CloudProviderId;
  name: string;
  /** One-line user-facing description shown in Settings. */
  description: string;
  /** Label for the bring-your-own OAuth client id field. */
  clientIdLabel: string;
  /** Short setup instructions (where to create the OAuth app + redirect URI). */
  setupHint: string;
  /** Implicit-token providers (Google) return the token in the redirect fragment. */
  implicitTokenFlow: boolean;
  buildAuthorizeUrl(input: {
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge?: string;
  }): string;
  /** Code-flow token exchange (PKCE). Absent for implicit providers. */
  exchangeCode?(input: {
    clientId: string;
    redirectUri: string;
    code: string;
    codeVerifier: string;
  }): Promise<TokenSet>;
  refreshToken?(input: { clientId: string; refreshToken: string }): Promise<TokenSet>;
  validateToken(accessToken: string): Promise<CloudAccount>;
  listBackups(accessToken: string): Promise<CloudBackupInfo[]>;
  /** Upload bytes as `name`, chunked/resumable where supported. Returns the file id/path. */
  upload(accessToken: string, name: string, bytes: Uint8Array): Promise<string>;
  download(accessToken: string, id: string): Promise<Uint8Array>;
  deleteBackup(accessToken: string, id: string): Promise<void>;
}

export const BACKUP_FILE_PREFIX = "nextonlist-backup-";
export const MANIFEST_SUFFIX = ".manifest.json";
export const MAX_CLOUD_VERSIONS = 10;

export function backupFileName(isoString: string, generation: number): string {
  const stamp = isoString.replace(/[:.]/g, "-");
  return `${BACKUP_FILE_PREFIX}${stamp}-g${generation}.json`;
}

export function manifestName(backupName: string): string {
  return backupName.replace(/\.json$/, MANIFEST_SUFFIX);
}

export function isBackupManifestName(name: string): boolean {
  return name.startsWith(BACKUP_FILE_PREFIX) && name.endsWith(MANIFEST_SUFFIX);
}

export function parseManifest(bytes: Uint8Array, fallbackId: string): CloudBackupInfo | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<CloudBackupInfo>;
    if (
      typeof parsed.name !== "string" ||
      typeof parsed.sha256 !== "string" ||
      typeof parsed.generation !== "number"
    ) {
      return null;
    }
    return {
      id: typeof parsed.id === "string" && parsed.id ? parsed.id : fallbackId,
      name: parsed.name,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
      generation: parsed.generation,
      sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : 0,
      sha256: parsed.sha256,
      includesAttachments: parsed.includesAttachments !== false,
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "",
      heads: Array.isArray(parsed.heads) ? parsed.heads : [],
    };
  } catch {
    return null;
  }
}
