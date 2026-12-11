// Cryptographic identity (spec §2.1). Established libraries only — no custom crypto.
//
// Scheme (see docs/SECURITY.md for rationale and test vectors):
//   256-bit CSPRNG entropy ──BIP39──▶ 24-word recovery phrase
//   phrase ──BIP39 seed (PBKDF2-HMAC-SHA512, empty passphrase)──▶ 64-byte seed
//   seed ──HKDF-SHA256(domain separation)──▶ signing key (secp256k1/Schnorr, Nostr pubkey)
//                                        └─▶ data key (AES-256-GCM for sync payloads)
//   password ──PBKDF2-HMAC-SHA256 (600k, WebCrypto)──▶ AES-GCM wraps {seed,email,pubkey}
//   wrapped vault lives in IndexedDB; plaintext seed exists only in memory while unlocked.
//
// This deliberately does NOT use the NIP-06 derivation path: the entropy is the
// recoverable secret, and HKDF domain separation keeps signing and encryption
// keys independent regardless of future NIP-06 guidance changes.

import { schnorr } from "@noble/curves/secp256k1.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { bech32 } from "@scure/base";
import { kvDel, kvGet, kvSet } from "../local-db";

const VAULT_KEY = "identity-vault-v1";
const HKDF_SALT = new TextEncoder().encode("nextonlist-identity-v1");
const PBKDF2_ITERATIONS = 600_000;

export interface LocalUser {
  /** Cryptographic account identifier: Nostr secp256k1 public key (hex). */
  id: string;
  /** Human-readable label only — never used as identity, never published. */
  email: string;
}

export type IdentityErrorCode =
  "NO_VAULT" | "WRONG_PASSWORD" | "EMAIL_MISMATCH" | "INVALID_PHRASE" | "LOCKED" | "CORRUPT_VAULT";

export class IdentityError extends Error {
  code: IdentityErrorCode;
  constructor(code: IdentityErrorCode, message: string) {
    super(message);
    this.name = "IdentityError";
    this.code = code;
  }
}

interface VaultRecord {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltB64: string;
  nonceB64: string;
  ctB64: string;
  createdAt: string;
}

interface VaultPayload {
  v: 1;
  /** Root seed (phrase-derived). Empty on paired devices — they hold only the data key below. */
  seedB64: string;
  /** Account data key (only on paired vaults; root vaults derive it from the seed). */
  dataKeyB64?: string;
  email: string;
  pubkeyHex: string;
  // Device credential (vault v2 fields; absent in legacy vaults, migrated on unlock).
  devicePrivB64?: string;
  devicePubHex?: string;
  deviceId?: string;
}

interface Session {
  /** Root seed; empty on paired devices (root authority stays with phrase-restored/devices that created the account). */
  seed: Uint8Array;
  email: string;
  pubkeyHex: string;
  /** Root signing secret; null on paired devices (they cannot issue root certificates). */
  signingPriv: Uint8Array | null;
  devicePriv: Uint8Array;
  devicePubHex: string;
  deviceId: string;
  dataKey: Uint8Array;
}

let session: Session | undefined;

/* ---------------- encoding helpers ---------------- */

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export function npubFromPubkeyHex(pubkeyHex: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(pubkeyHex)) throw new Error("Invalid public key.");
  const bytes = new Uint8Array(pubkeyHex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(pubkeyHex.slice(i * 2, i * 2 + 2), 16);
  return bech32.encode("npub", bech32.toWords(bytes));
}

/* ---------------- key derivation ---------------- */

export function mnemonicFromEntropy(entropy: Uint8Array): string {
  return entropyToMnemonic(entropy, wordlist);
}

export function validatePhrase(phrase: string): boolean {
  return validateMnemonic(normalizePhrase(phrase), wordlist);
}

export function normalizePhrase(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

export function seedFromPhrase(phrase: string): Uint8Array {
  if (!validatePhrase(phrase)) {
    throw new IdentityError(
      "INVALID_PHRASE",
      "That recovery phrase isn't valid. Check the words and try again.",
    );
  }
  return mnemonicToSeedSync(normalizePhrase(phrase));
}

export function signingPrivFromSeed(seed: Uint8Array): Uint8Array {
  return hkdf(sha256, seed, HKDF_SALT, new TextEncoder().encode("nextonlist/signing/v1"), 32);
}

export function dataKeyBytesFromSeed(seed: Uint8Array): Uint8Array {
  return hkdf(sha256, seed, HKDF_SALT, new TextEncoder().encode("nextonlist/data-key/v1"), 32);
}

export function pubkeyHexFromSeed(seed: Uint8Array): string {
  return hex(schnorr.getPublicKey(signingPrivFromSeed(seed)));
}

/* ---------------- password wrapping (vault) ---------------- */

async function passwordKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function wrapPayload(payload: VaultPayload, password: string): Promise<VaultRecord> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await passwordKey(password, salt, PBKDF2_ITERATIONS);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToB64(salt),
    nonceB64: bytesToB64(nonce),
    ctB64: bytesToB64(new Uint8Array(ct)),
    createdAt: new Date().toISOString(),
  };
}

function corruptVault(): IdentityError {
  return new IdentityError(
    "CORRUPT_VAULT",
    "The local vault record is damaged or was tampered with. Your recovery phrase can restore the account on this device.",
  );
}

async function unwrapPayload(vault: VaultRecord, password: string): Promise<VaultPayload> {
  // Validate the stored record before trusting any field (audit H-1): an
  // attacker with IDB write access must not be able to force unbounded KDF
  // work (DoS) or smuggle malformed parameters into WebCrypto.
  let salt: Uint8Array, nonce: Uint8Array, ct: Uint8Array;
  try {
    salt = b64ToBytes(vault.saltB64);
    nonce = b64ToBytes(vault.nonceB64);
    ct = b64ToBytes(vault.ctB64);
  } catch {
    throw corruptVault();
  }
  if (
    vault.v !== 1 ||
    vault.kdf !== "PBKDF2-SHA256" ||
    !Number.isSafeInteger(vault.iterations) ||
    vault.iterations < 100_000 ||
    vault.iterations > 2_000_000 ||
    salt.length !== 16 ||
    nonce.length !== 12 ||
    ct.length === 0
  ) {
    throw corruptVault();
  }
  const key = await passwordKey(password, salt, vault.iterations);
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      key,
      ct as BufferSource,
    );
    const payload = JSON.parse(new TextDecoder().decode(pt)) as VaultPayload;
    if (!payload?.email || !payload?.pubkeyHex || (!payload.seedB64 && !payload.dataKeyB64)) {
      throw corruptVault();
    }
    return payload;
  } catch (err) {
    if (err instanceof IdentityError) throw err;
    throw new IdentityError(
      "WRONG_PASSWORD",
      "Incorrect password for this device. Check it and try again.",
    );
  }
}

/* ---------------- session ---------------- */

interface DeviceKeypair {
  priv: Uint8Array;
  pubHex: string;
  deviceId: string;
}

function generateDeviceKeypair(): DeviceKeypair {
  const priv = crypto.getRandomValues(new Uint8Array(32));
  return {
    priv,
    pubHex: hex(schnorr.getPublicKey(priv)),
    deviceId: crypto.randomUUID(),
  };
}

function payloadWithDevice(payload: VaultPayload): {
  payload: VaultPayload;
  device: DeviceKeypair;
} {
  if (payload.devicePrivB64 && payload.devicePubHex && payload.deviceId) {
    return {
      payload,
      device: {
        priv: b64ToBytes(payload.devicePrivB64),
        pubHex: payload.devicePubHex,
        deviceId: payload.deviceId,
      },
    };
  }
  const device = generateDeviceKeypair();
  return {
    payload: {
      ...payload,
      devicePrivB64: bytesToB64(device.priv),
      devicePubHex: device.pubHex,
      deviceId: device.deviceId,
    },
    device,
  };
}

function setSession(
  seed: Uint8Array,
  email: string,
  pubkeyHex: string,
  device: DeviceKeypair,
  dataKey: Uint8Array,
): LocalUser {
  session = {
    seed,
    email,
    pubkeyHex,
    signingPriv: seed.length ? signingPrivFromSeed(seed) : null,
    devicePriv: device.priv,
    devicePubHex: device.pubHex,
    deviceId: device.deviceId,
    dataKey,
  };
  return { id: pubkeyHex, email };
}

function requireSession(): Session {
  if (!session)
    throw new IdentityError("LOCKED", "Identity is locked. Unlock with your password first.");
  return session;
}

export function currentUser(): LocalUser | null {
  return session ? { id: session.pubkeyHex, email: session.email } : null;
}

export function isUnlocked(): boolean {
  return !!session;
}

export function lock(): void {
  session = undefined;
}

export function getSigningSecret(): Uint8Array | null {
  return session ? session.signingPriv : null;
}

/** Device signing secret — used for sync events. Root secret stays reserved for device certificates. */
export function getDeviceSigningSecret(): Uint8Array | null {
  return session ? session.devicePriv : null;
}

export function getDevicePubkeyHex(): string | null {
  return session ? session.devicePubHex : null;
}

export function getDeviceId(): string | null {
  return session ? session.deviceId : null;
}

/** Root seed copy for secure device handoff only (pairing). Never log or persist outside the vault. */
export function getSeedBytes(): Uint8Array | null {
  return session ? new Uint8Array(session.seed) : null;
}

export async function hasVault(): Promise<boolean> {
  return !!(await kvGet<VaultRecord>(VAULT_KEY));
}

export async function deleteVault(): Promise<void> {
  session = undefined;
  await kvDel(VAULT_KEY);
}

/* ---------------- account lifecycle ---------------- */

export interface CreateIdentityResult {
  user: LocalUser;
  mnemonic: string;
  npub: string;
}

export async function createIdentity(input: {
  email: string;
  password: string;
}): Promise<CreateIdentityResult> {
  const email = input.email.trim().toLowerCase();
  const entropy = crypto.getRandomValues(new Uint8Array(32));
  const mnemonic = mnemonicFromEntropy(entropy);
  const seed = mnemonicToSeedSync(mnemonic);
  const pubkeyHex = pubkeyHexFromSeed(seed);
  const { payload, device } = payloadWithDevice({
    v: 1,
    seedB64: bytesToB64(seed),
    email,
    pubkeyHex,
  });
  await kvSet(VAULT_KEY, await wrapPayload(payload, input.password));
  const user = setSession(seed, email, pubkeyHex, device, dataKeyBytesFromSeed(seed));
  return { user, mnemonic, npub: npubFromPubkeyHex(pubkeyHex) };
}

export async function unlock(input: { email: string; password: string }): Promise<LocalUser> {
  const vault = await kvGet<VaultRecord>(VAULT_KEY);
  if (!vault) {
    throw new IdentityError(
      "NO_VAULT",
      "No local account exists on this device yet. Create one, or restore with your recovery phrase.",
    );
  }
  const payload = await unwrapPayload(vault, input.password);
  if (payload.email !== input.email.trim().toLowerCase()) {
    session = undefined;
    throw new IdentityError(
      "EMAIL_MISMATCH",
      "That email doesn't match the local account on this device.",
    );
  }
  // Migrate legacy v1 vaults: mint a device keypair and re-wrap in place.
  const hadDevice = !!(payload.devicePrivB64 && payload.devicePubHex && payload.deviceId);
  const { payload: migrated, device } = payloadWithDevice(payload);
  if (!hadDevice) await kvSet(VAULT_KEY, await wrapPayload(migrated, input.password));
  const seed = payload.seedB64 ? b64ToBytes(payload.seedB64) : new Uint8Array(0);
  const dataKey = payload.dataKeyB64 ? b64ToBytes(payload.dataKeyB64) : dataKeyBytesFromSeed(seed);
  return setSession(seed, payload.email, payload.pubkeyHex, device, dataKey);
}

export async function restoreFromPhrase(input: {
  phrase: string;
  email: string;
  password: string;
}): Promise<LocalUser> {
  const seed = seedFromPhrase(input.phrase);
  const email = input.email.trim().toLowerCase();
  const pubkeyHex = pubkeyHexFromSeed(seed);
  const { payload, device } = payloadWithDevice({
    v: 1,
    seedB64: bytesToB64(seed),
    email,
    pubkeyHex,
  });
  await kvSet(VAULT_KEY, await wrapPayload(payload, input.password));
  return setSession(seed, email, pubkeyHex, device, dataKeyBytesFromSeed(seed));
}

/** Restore from raw seed bytes received over a pairing channel (seed already unwrapped by pairing code). */
export async function restoreFromSeedBytes(input: {
  seed: Uint8Array;
  email: string;
  password: string;
}): Promise<LocalUser> {
  if (input.seed.length !== 64) throw corruptVault();
  const email = input.email.trim().toLowerCase();
  const pubkeyHex = pubkeyHexFromSeed(input.seed);
  const { payload, device } = payloadWithDevice({
    v: 1,
    seedB64: bytesToB64(input.seed),
    email,
    pubkeyHex,
  });
  await kvSet(VAULT_KEY, await wrapPayload(payload, input.password));
  return setSession(
    new Uint8Array(input.seed),
    email,
    pubkeyHex,
    device,
    dataKeyBytesFromSeed(input.seed),
  );
}

/**
 * Enroll this device with only the account data key (pairing handoff).
 * The vault deliberately contains NO root seed: this device can sync and
 * decrypt, and can chain-enroll further devices, but it cannot issue
 * root-signed certificates or re-enroll itself after revocation.
 */
export async function restoreFromDataKey(input: {
  dataKey: Uint8Array;
  accountPubHex: string;
  email: string;
  password: string;
}): Promise<LocalUser> {
  if (input.dataKey.length !== 32 || !/^[0-9a-fA-F]{64}$/.test(input.accountPubHex))
    throw corruptVault();
  const email = input.email.trim().toLowerCase();
  const { payload, device } = payloadWithDevice({
    v: 1,
    seedB64: "",
    dataKeyB64: bytesToB64(input.dataKey),
    email,
    pubkeyHex: input.accountPubHex,
  });
  await kvSet(VAULT_KEY, await wrapPayload(payload, input.password));
  return setSession(
    new Uint8Array(0),
    email,
    input.accountPubHex,
    device,
    new Uint8Array(input.dataKey),
  );
}

/** Account data key copy for secure pairing handoff. Never log or persist outside the vault. */
export function getDataKeyBytes(): Uint8Array | null {
  return session ? new Uint8Array(session.dataKey) : null;
}

/** True only on phrase-created/restored devices (root seed present). */
export function hasRootKey(): boolean {
  return !!session?.signingPriv;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const vault = await kvGet<VaultRecord>(VAULT_KEY);
  if (!vault) throw new IdentityError("NO_VAULT", "No local account exists on this device yet.");
  const payload = await unwrapPayload(vault, currentPassword);
  await kvSet(VAULT_KEY, await wrapPayload(payload, newPassword));
}

/* ---------------- data-key encryption (sync payloads) ---------------- */

async function dataCryptoKey(): Promise<CryptoKey> {
  const raw = requireSession().dataKey;
  return crypto.subtle.importKey(
    "raw",
    raw as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt bytes for relay publication. Format: v1.<nonceB64>.<ctB64> */
export async function encryptWithDataKey(plaintext: Uint8Array): Promise<string> {
  const key = await dataCryptoKey();
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    key,
    plaintext as BufferSource,
  );
  return `v1.${bytesToB64(nonce)}.${bytesToB64(new Uint8Array(ct))}`;
}

export async function decryptWithDataKey(payload: string): Promise<Uint8Array> {
  const [v, nonceB64, ctB64] = payload.split(".");
  if (v !== "v1" || !nonceB64 || !ctB64) throw new Error("Unsupported sync payload format.");
  const key = await dataCryptoKey();
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(nonceB64) as BufferSource },
    key,
    b64ToBytes(ctB64) as BufferSource,
  );
  return new Uint8Array(pt);
}

// Re-exported for tests/callers that need raw signing synchronously.
export { schnorr };
