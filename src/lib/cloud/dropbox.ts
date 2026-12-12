// Dropbox adapter. PKCE code flow with offline (refresh-token) access;
// scopes limited to files.metadata.read + files.content.read/write under a
// dedicated "/NextOnList Backups" folder. Uploads use upload sessions with
// 8 MiB appends for larger backups. The user supplies their own Dropbox app
// key (App settings → OAuth2 redirect URI must include <origin>/cloud-callback).

import type { CloudProvider, CloudBackupInfo } from "./types";
import { isBackupManifestName, parseManifest } from "./types";
import { tokenRequest, toTokenSet } from "./oauth";

const FOLDER = "/NextOnList Backups";
const CHUNK_BYTES = 8 * 1024 * 1024;
const AUTHORIZE = "https://www.dropbox.com/oauth2/authorize";
const TOKEN_ENDPOINT = "https://api.dropboxapi.com/oauth2/token";

async function rpc(path: string, token: string, arg: unknown): Promise<unknown> {
  const res = await fetch(`https://api.dropboxapi.com/2/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(arg),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Dropbox request failed (${res.status}) ${text.slice(0, 160)}`);
  }
  return res.json().catch(() => ({}));
}

function dropboxPath(name: string): string {
  return `${FOLDER}/${name}`;
}

export const dropboxProvider: CloudProvider = {
  id: "dropbox",
  name: "Dropbox",
  description: "Back up to a NextOnList Backups folder in your Dropbox.",
  clientIdLabel: "Dropbox app key",
  setupHint:
    "Create an app at dropbox.com/developers/apps (Scoped access, App folder), add permissions files.metadata.read, files.content.read, files.content.write, and register <origin>/cloud-callback as an OAuth2 redirect URI.",
  implicitTokenFlow: false,

  buildAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      token_access_type: "offline",
      scope: "files.metadata.read files.content.read files.content.write",
      redirect_uri: redirectUri,
      code_challenge_method: "S256",
      code_challenge: codeChallenge ?? "",
      state,
    });
    return `${AUTHORIZE}?${params}`;
  },

  async exchangeCode({ clientId, redirectUri, code, codeVerifier }) {
    const resp = await tokenRequest(TOKEN_ENDPOINT, {
      client_id: clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });
    return toTokenSet(resp);
  },

  async refreshToken({ clientId, refreshToken }) {
    const resp = await tokenRequest(TOKEN_ENDPOINT, {
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    return toTokenSet(resp, refreshToken);
  },

  async validateToken(accessToken) {
    const data = (await rpc("users/get_current_account", accessToken, null)) as {
      email?: string;
      name?: { display_name?: string };
    };
    return { label: data.email || data.name?.display_name || "Dropbox account" };
  },

  async listBackups(accessToken) {
    let data: { entries?: { name: string; id: string; path_display?: string }[] };
    try {
      data = (await rpc("files/list_folder", accessToken, {
        path: FOLDER,
        recursive: false,
        limit: 200,
      })) as typeof data;
    } catch {
      return []; // Folder may not exist yet.
    }
    const infos: CloudBackupInfo[] = [];
    for (const entry of data.entries ?? []) {
      if (!isBackupManifestName(entry.name)) continue;
      try {
        const bytes = await dropboxProvider.download(
          accessToken,
          entry.path_display ?? dropboxPath(entry.name),
        );
        const info = parseManifest(bytes, entry.id);
        if (info)
          infos.push({ ...info, manifestId: entry.path_display ?? dropboxPath(entry.name) });
      } catch {
        // Skip unreadable manifests.
      }
    }
    return infos.sort((a, b) => b.generation - a.generation);
  },

  async upload(accessToken, name, bytes) {
    const path = dropboxPath(name);
    if (bytes.length <= CHUNK_BYTES) {
      const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Dropbox-API-Arg": JSON.stringify({ path, mode: "overwrite", autorename: false }),
          "Content-Type": "application/octet-stream",
        },
        body: bytes as BodyInit,
      });
      if (!res.ok) throw new Error(`Dropbox upload failed (${res.status}).`);
      const data = (await res.json().catch(() => ({}))) as { id?: string };
      return data.id ?? path;
    }
    const startRes = await fetch("https://content.dropboxapi.com/2/files/upload_session/start", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Dropbox-API-Arg": JSON.stringify({ close: false }),
        "Content-Type": "application/octet-stream",
      },
      body: bytes.slice(0, CHUNK_BYTES) as BodyInit,
    });
    if (!startRes.ok) throw new Error(`Dropbox upload session failed (${startRes.status}).`);
    const start = (await startRes.json()) as { session_id: string };
    let offset = CHUNK_BYTES;
    while (bytes.length - offset > CHUNK_BYTES) {
      const res = await fetch("https://content.dropboxapi.com/2/files/upload_session/append_v2", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Dropbox-API-Arg": JSON.stringify({
            cursor: { session_id: start.session_id, offset },
            close: false,
          }),
          "Content-Type": "application/octet-stream",
        },
        body: bytes.slice(offset, offset + CHUNK_BYTES) as BodyInit,
      });
      if (!res.ok) throw new Error(`Dropbox upload append failed (${res.status}).`);
      offset += CHUNK_BYTES;
    }
    const finishRes = await fetch("https://content.dropboxapi.com/2/files/upload_session/finish", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Dropbox-API-Arg": JSON.stringify({
          cursor: { session_id: start.session_id, offset },
          commit: { path, mode: "overwrite", autorename: false },
        }),
        "Content-Type": "application/octet-stream",
      },
      body: bytes.slice(offset) as BodyInit,
    });
    if (!finishRes.ok) throw new Error(`Dropbox upload finish failed (${finishRes.status}).`);
    const done = (await finishRes.json().catch(() => ({}))) as { id?: string };
    return done.id ?? path;
  },

  async download(accessToken, id) {
    const path = id.startsWith("/") ? id : dropboxPath(id);
    const res = await fetch("https://content.dropboxapi.com/2/files/download", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Dropbox-API-Arg": JSON.stringify({ path }),
      },
    });
    if (!res.ok) throw new Error(`Dropbox download failed (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  },

  async deleteBackup(accessToken, id) {
    const path = id.startsWith("/") ? id : dropboxPath(id);
    await rpc("files/delete_v2", accessToken, { path });
  },
};
