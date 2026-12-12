// Microsoft OneDrive adapter. Scope: Files.ReadWrite.AppFolder (minimal —
// only this app's AppFolder) + offline_access for refresh tokens. PKCE code
// flow against login.microsoftonline.com; uploads use createUploadSession
// chunking (640 KiB ranges) for larger backups, simple PUT for small ones.
// The user supplies their own Azure app registration client ID.

import type { CloudProvider, CloudBackupInfo } from "./types";
import { isBackupManifestName, parseManifest } from "./types";
import { tokenRequest, toTokenSet } from "./oauth";

const GRAPH = "https://graph.microsoft.com/v1.0";
const FOLDER = "NextOnList Backups";
const CHUNK_BYTES = 640 * 1024; // multiple of 320 KiB per Graph guidance
const AUTHORIZE = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const TOKEN_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/token";

function itemPath(name: string): string {
  return `/me/drive/special/appRoot:/${encodeURIComponent(FOLDER)}/${encodeURIComponent(name)}`;
}

async function graphFetch(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${GRAPH}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OneDrive request failed (${res.status}) ${text.slice(0, 160)}`);
  }
  return res;
}

async function listFolderNames(token: string): Promise<{ name: string; id: string }[]> {
  const res = await graphFetch(
    `/me/drive/special/appRoot:/${encodeURIComponent(FOLDER)}:/children?$top=200`,
    token,
  );
  const data = (await res.json()) as { value?: { name: string; id: string }[] };
  return data.value ?? [];
}

export const oneDriveProvider: CloudProvider = {
  id: "onedrive",
  name: "Microsoft OneDrive",
  description: "Back up to an app-only folder in your OneDrive (AppFolder access only).",
  clientIdLabel: "Microsoft application (client) ID",
  setupHint:
    "Register an app in Microsoft Entra (App registrations), add a Single-page application redirect URI <origin>/cloud-callback, and grant Files.ReadWrite.AppFolder + offline_access API permissions.",
  implicitTokenFlow: false,

  buildAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "Files.ReadWrite.AppFolder offline_access",
      state,
      code_challenge_method: "S256",
      code_challenge: codeChallenge ?? "",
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
      scope: "Files.ReadWrite.AppFolder offline_access",
    });
    return toTokenSet(resp, refreshToken);
  },

  async validateToken(accessToken) {
    const res = await graphFetch("/me?$select=displayName,mail,userPrincipalName", accessToken);
    const data = (await res.json()) as {
      displayName?: string;
      mail?: string;
      userPrincipalName?: string;
    };
    return {
      label: data.mail || data.userPrincipalName || data.displayName || "Microsoft account",
    };
  },

  async listBackups(accessToken) {
    let items: { name: string; id: string }[];
    try {
      items = await listFolderNames(accessToken);
    } catch {
      return []; // App folder may not exist yet — no backups.
    }
    const infos: CloudBackupInfo[] = [];
    for (const item of items) {
      if (!isBackupManifestName(item.name)) continue;
      try {
        const bytes = await oneDriveProvider.download(accessToken, item.name);
        const info = parseManifest(bytes, item.id);
        if (info) infos.push({ ...info, manifestId: item.id });
      } catch {
        // Skip unreadable manifests.
      }
    }
    return infos.sort((a, b) => b.generation - a.generation);
  },

  async upload(accessToken, name, bytes) {
    if (bytes.length <= 4 * 1024 * 1024) {
      const res = await graphFetch(`${itemPath(name)}:/content`, accessToken, {
        method: "PUT",
        body: bytes as BodyInit,
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string };
      return data.id ?? name;
    }
    const sessionRes = await graphFetch(`${itemPath(name)}:/createUploadSession`, accessToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item: { name } }),
    });
    const session = (await sessionRes.json()) as { uploadUrl: string };
    let offset = 0;
    while (offset < bytes.length) {
      const end = Math.min(offset + CHUNK_BYTES, bytes.length);
      const res = await fetch(session.uploadUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes ${offset}-${end - 1}/${bytes.length}` },
        body: bytes.slice(offset, end) as BodyInit,
      });
      if (res.status === 202) {
        offset = end;
        continue;
      }
      if (!res.ok) throw new Error(`OneDrive upload chunk failed (${res.status}).`);
      const data = (await res.json().catch(() => ({}))) as { id?: string };
      return data.id ?? name;
    }
    return name;
  },

  async download(accessToken, id) {
    // `id` may be a file id or a bare file name inside the app folder.
    const path = id.includes(".json")
      ? `${itemPath(id)}:/content`
      : `/me/drive/items/${encodeURIComponent(id)}/content`;
    const res = await graphFetch(path, accessToken);
    return new Uint8Array(await res.arrayBuffer());
  },

  async deleteBackup(accessToken, id) {
    const path = id.includes(".json") ? itemPath(id) : `/me/drive/items/${id}`;
    await graphFetch(path, accessToken, { method: "DELETE" });
  },
};
