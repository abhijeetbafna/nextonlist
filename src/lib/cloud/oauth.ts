// Shared OAuth helpers: PKCE (RFC 7636) + form-encoded token requests.
// No provider SDKs are used — authorization endpoints are opened in a popup
// and tokens return via /cloud-callback (postMessage to the opener, which
// holds the unlocked session and encrypts the token at rest).

import type { TokenSet } from "./types";

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export function randomB64Url(byteLength: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomB64Url(48);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}

export function createState(): string {
  return randomB64Url(24);
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number; // seconds
  id_token?: string;
}

export function toTokenSet(resp: TokenResponse, previousRefresh?: string): TokenSet {
  if (!resp.access_token) throw new Error("Provider returned no access token.");
  const expiresInMs = (resp.expires_in ?? 3600) * 1000;
  return {
    accessToken: resp.access_token,
    refreshToken: resp.refresh_token ?? previousRefresh,
    expiresAt: Date.now() + expiresInMs,
  };
}

/** POST a form-encoded token request; throws with the provider's error text. */
export async function tokenRequest(
  url: string,
  form: Record<string, string>,
): Promise<TokenResponse> {
  const body = new URLSearchParams(form);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse & {
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || `Token request failed (${res.status}).`,
    );
  }
  return data;
}

/** Parse an implicit-flow redirect fragment (#access_token=…&expires_in=…). */
export function parseImplicitFragment(hash: string): TokenSet | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const accessToken = params.get("access_token");
  if (!accessToken) return null;
  const expiresIn = Number(params.get("expires_in") ?? 3600);
  return { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
