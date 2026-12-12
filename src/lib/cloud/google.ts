// Google Drive adapter (reference implementation).
// Scope: drive.file (minimal — only files this app creates). Implicit token
// flow: tokens arrive in the redirect fragment and are handed to the opener
// window, which encrypts them at rest. Uploads use Drive's resumable upload
// protocol in 8 MiB chunks; downloads use alt=media. The user supplies their
// own OAuth client ID (no backend / no shared app registration exists).

import type { CloudProvider, CloudBackupInfo } from "./types";
import { isBackupManifestName, parseManifest } from "./types";

const CHUNK_BYTES = 8 * 1024 * 1024; // Drive requires multiples of 256 KiB

async function driveFetch(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Drive request failed (${res.status}) ${text.slice(0, 160)}`);
  }
  return res;
}

async function listManifestFiles(token: string): Promise<{ id: string; name: string }[]> {
  const q = encodeURIComponent(
    `name contains 'nextonlist-backup-' and name contains '.manifest.json' and trashed = false`,
  );
  const res = await driveFetch(`files?q=${q}&fields=files(id,name)&pageSize=100`, token);
  const data = (await res.json()) as { files?: { id: string; name: string }[] };
  return (data.files ?? []).filter((f) => isBackupManifestName(f.name));
}

async function downloadBytes(token: string, id: string): Promise<Uint8Array> {
  const res = await driveFetch(`files/${id}?alt=media`, token);
  return new Uint8Array(await res.arrayBuffer());
}

export const googleDriveProvider: CloudProvider = {
  id: "google-drive",
  name: "Google Drive",
  description: "Back up to a NextOnList folder in your Drive (drive.file access only).",
  clientIdLabel: "Google OAuth client ID",
  setupHint:
    "Create an OAuth 2.0 Web client ID in Google Cloud Console (APIs & Services → Credentials), enable the Drive API, and add this app's origin as an authorized redirect URI: <origin>/cloud-callback.",
  implicitTokenFlow: true,

  buildAuthorizeUrl({ clientId, redirectUri, state }) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "token",
      scope: "https://www.googleapis.com/auth/drive.file",
      include_granted_scopes: "true",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  },

  async validateToken(accessToken) {
    const res = await driveFetch("about?fields=user(displayName,emailAddress)", accessToken);
    const data = (await res.json()) as { user?: { displayName?: string; emailAddress?: string } };
    return { label: data.user?.emailAddress || data.user?.displayName || "Google account" };
  },

  async listBackups(accessToken) {
    const manifests = await listManifestFiles(accessToken);
    const infos: CloudBackupInfo[] = [];
    for (const m of manifests) {
      try {
        const info = parseManifest(await downloadBytes(accessToken, m.id), m.id);
        if (info) infos.push({ ...info, manifestId: m.id });
      } catch {
        // Skip unreadable manifests; engine surfaces partial lists honestly.
      }
    }
    return infos.sort((a, b) => b.generation - a.generation);
  },

  async upload(accessToken, name, bytes) {
    // Resumable upload: initiate session, then PUT 8 MiB chunks.
    const initRes = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name, mimeType: "application/json" }),
      },
    );
    if (!initRes.ok) {
      throw new Error(`Google Drive upload session failed (${initRes.status}).`);
    }
    const sessionUrl = initRes.headers.get("Location");
    if (!sessionUrl) throw new Error("Google Drive did not return an upload session URL.");

    let offset = 0;
    // Drive requires chunk sizes that are multiples of 256 KiB (except final).
    for (;;) {
      const end = Math.min(offset + CHUNK_BYTES, bytes.length);
      const chunk = bytes.slice(offset, end);
      const isLast = end >= bytes.length;
      const res = await fetch(sessionUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Content-Range": `bytes ${offset}-${end - 1}/${bytes.length}`,
        },
        body: chunk as BodyInit,
      });
      if (res.status === 308) {
        // Resume: confirm how many bytes the server holds.
        const range = res.headers.get("Range");
        const match = range?.match(/bytes=0-(\d+)/);
        offset = match ? Number(match[1]) + 1 : end;
        continue;
      }
      if (!res.ok) throw new Error(`Google Drive upload chunk failed (${res.status}).`);
      if (isLast) {
        const done = (await res.json().catch(() => ({}))) as { id?: string };
        return done.id ?? name;
      }
      offset = end;
    }
  },

  async download(accessToken, id) {
    return downloadBytes(accessToken, id);
  },

  async deleteBackup(accessToken, id) {
    await driveFetch(`files/${id}`, accessToken, { method: "DELETE" });
    // Best-effort manifest cleanup happens in the engine via delete-by-name
    // listing; the payload deletion above is the security-relevant half.
  },
};
