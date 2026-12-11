// QR device pairing (spec §2.6): invite codec + key wrapping for handoff.
// The QR/invite code contains only public keys, device id, nonce and expiry —
// never key material. The account DATA KEY (not the root seed) is wrapped to
// the new device's ECDH public key and transferred over the authenticated
// pairing session (WebRTC DataChannel, or copy/paste fallback codes), along
// with a device-chained enrollment certificate. See docs/DEVICE_PAIRING.md.

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { kvGet, kvSet } from "../local-db";

const INVITE_TTL_MS = 10 * 60 * 1000;

export interface PairingInvite {
  v: 1;
  purpose: "nextonlist-pairing";
  pubkeyHex: string;
  /** Approving device's pubkey — offers are NIP-44-encrypted to it (paired devices hold no root key). */
  enrollerPubHex?: string;
  deviceId: string;
  nonceHex: string;
  exp: number;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function fromB64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function hexToBytes(hexStr: string): Uint8Array {
  const out = new Uint8Array(hexStr.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

export function createPairingInvite(
  pubkeyHex: string,
  enrollerPubHex?: string,
  now = Date.now(),
): { invite: PairingInvite; code: string } {
  const invite: PairingInvite = {
    v: 1,
    purpose: "nextonlist-pairing",
    pubkeyHex,
    ...(enrollerPubHex ? { enrollerPubHex } : {}),
    deviceId: crypto.randomUUID(),
    nonceHex: toHex(crypto.getRandomValues(new Uint8Array(16))),
    exp: now + INVITE_TTL_MS,
  };
  return { invite, code: b64url(new TextEncoder().encode(JSON.stringify(invite))) };
}

export function parsePairingInvite(code: string, now = Date.now()): PairingInvite {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromB64url(code.trim())));
  } catch {
    throw new Error("That pairing code isn't valid.");
  }
  const inv = parsed as PairingInvite;
  if (
    inv?.v !== 1 ||
    inv.purpose !== "nextonlist-pairing" ||
    typeof inv.pubkeyHex !== "string" ||
    inv.pubkeyHex.length !== 64 ||
    typeof inv.exp !== "number"
  ) {
    throw new Error("That pairing code isn't valid.");
  }
  if (inv.exp <= now)
    throw new Error("That pairing invitation has expired. Create a new one on the other device.");
  return inv;
}

/* Seed wrapping to a device public key (ECDH + HKDF + AES-GCM). */

async function wrapKey(sharedSecret: Uint8Array): Promise<CryptoKey> {
  const raw = hkdf(
    sha256,
    sharedSecret,
    new TextEncoder().encode("nextonlist-pairing-v1"),
    new TextEncoder().encode("seed-wrap"),
    32,
  );
  return crypto.subtle.importKey(
    "raw",
    raw as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const CONSUMED_KEY = "pairing-consumed-nonces";

async function consumedNonces(): Promise<string[]> {
  return (await kvGet<string[]>(CONSUMED_KEY)) ?? [];
}

export async function hasConsumedNonce(nonceHex: string): Promise<boolean> {
  return (await consumedNonces()).includes(nonceHex);
}

/** Mark an invite nonce used (single-use enforcement, audit M-1). */
export async function consumeInviteNonce(nonceHex: string): Promise<void> {
  const list = await consumedNonces();
  if (!list.includes(nonceHex)) await kvSet(CONSUMED_KEY, [...list.slice(-49), nonceHex]);
}

export async function assertInviteUsable(invite: PairingInvite): Promise<void> {
  if ((await consumedNonces()).includes(invite.nonceHex)) {
    throw new Error(
      "That pairing invitation has already been used. Create a new one on the other device.",
    );
  }
  if (invite.exp <= Date.now()) {
    throw new Error("That pairing invitation has expired. Create a new one on the other device.");
  }
}

/** Ephemeral device keypair for enrollment (the seed is wrapped to its pubkey). */
export function createDeviceKeypair(): { privHex: string; pubHex: string; deviceId: string } {
  const priv = crypto.getRandomValues(new Uint8Array(32));
  const pub = secp256k1.getPublicKey(priv, true);
  return { privHex: toHex(priv), pubHex: toHex(pub), deviceId: crypto.randomUUID() };
}

export interface WrappedSeed {
  ephemeralPubHex: string;
  nonceB64: string;
  ctB64: string;
}

export async function wrapSeedForPubkey(
  seed: Uint8Array,
  devicePubkeyHex: string,
): Promise<WrappedSeed> {
  const ephemeralPriv = crypto.getRandomValues(new Uint8Array(32));
  const ephemeralPub = secp256k1.getPublicKey(ephemeralPriv, true);
  const shared = secp256k1.getSharedSecret(ephemeralPriv, hexToBytes(devicePubkeyHex), true);
  const key = await wrapKey(shared);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    key,
    seed as BufferSource,
  );
  return {
    ephemeralPubHex: toHex(ephemeralPub),
    nonceB64: btoa(String.fromCharCode(...nonce)),
    ctB64: btoa(String.fromCharCode(...new Uint8Array(ct))),
  };
}

export async function unwrapSeedWithPrivkey(
  wrapped: WrappedSeed,
  devicePriv: Uint8Array,
): Promise<Uint8Array> {
  const shared = secp256k1.getSharedSecret(devicePriv, hexToBytes(wrapped.ephemeralPubHex), true);
  const key = await wrapKey(shared);
  const nonce = Uint8Array.from(atob(wrapped.nonceB64), (c) => c.charCodeAt(0));
  const ct = Uint8Array.from(atob(wrapped.ctB64), (c) => c.charCodeAt(0));
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    key,
    ct as BufferSource,
  );
  return new Uint8Array(pt);
}
