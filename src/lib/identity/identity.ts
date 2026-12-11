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
//
// Key epochs: the data key rotates on every device revocation. Epoch 0 is the
// legacy derived key above; epoch n ≥ 1 is HKDF(seed, `data-key/epoch-${n}`)
// for root devices and is distributed to paired devices wrapped per-device
// (see sync/keys.ts). A revoked paired device cannot decrypt data encrypted
// under later epochs. Learned epoch keys persist in an store encrypted under
// a key derived from the device key (itself inside the password vault), so
// no password needs to be retained in memory.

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
  /** Epoch of dataKeyB64 on paired vaults (keys learned later live in the epoch store). */
  dataEpoch?: number;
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
  /** Known epoch → data key. Root sessions derive epochs from the seed on demand. */
  epochKeys: Map<number, Uint8Array>;
  /** Epoch used for all new encryption. */
  currentEpoch: number;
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
  epochKeys: Map<number, Uint8Array>,
  currentEpoch: number,
): LocalUser {
  session = {
    seed,
    email,
    pubkeyHex,
    signingPriv: seed.length ? signingPrivFromSeed(seed) : null,
    devicePriv: device.priv,
    devicePubHex: device.pubHex,
    deviceId: device.deviceId,
    epochKeys,
    currentEpoch,
  };
  return { id: pubkeyHex, email };
}

/* ---------------- key epochs (rotation on revocation) ---------------- */

const EPOCH_STORE_KEY = "epoch-keys-v1";
export const MAX_DATA_EPOCH = 10_000;

export function deriveEpochKeyFromSeed(seed: Uint8Array, epoch: number): Uint8Array {
  if (epoch === 0) return dataKeyBytesFromSeed(seed);
  return hkdf(
    sha256,
    seed,
    HKDF_SALT,
    new TextEncoder().encode(`nextonlist/data-key/epoch-${epoch}`),
    32,
  );
}

/** Epoch key bytes, deriving from the seed when this is a root session. */
function epochKeyBytes(epoch: number): Uint8Array | null {
  const s = session;
  if (!s || !Number.isInteger(epoch) || epoch < 0 || epoch > MAX_DATA_EPOCH) return null;
  const hit = s.epochKeys.get(epoch);
  if (hit) return hit;
  if (s.seed.length) {
    const derived = deriveEpochKeyFromSeed(s.seed, epoch);
    s.epochKeys.set(epoch, derived);
    return derived;
  }
  return null;
}

export function getCurrentEpoch(): number {
  return session?.currentEpoch ?? 0;
}

export function hasEpochKey(epoch: number): boolean {
  return epochKeyBytes(epoch) !== null;
}

export function getEpochKeyBytes(epoch: number): Uint8Array | null {
  const k = epochKeyBytes(epoch);
  return k ? new Uint8Array(k) : null;
}

/** Root-only: derive (and cache) an epoch key from the seed, for distribution wraps. */
export function deriveEpochKey(epoch: number): Uint8Array | null {
  const s = session;
  if (!s?.seed.length) return null;
  const k = epochKeyBytes(epoch);
  return k ? new Uint8Array(k) : null;
}

async function epochStoreCryptoKey(devicePriv: Uint8Array): Promise<CryptoKey> {
  const raw = hkdf(
    sha256,
    devicePriv,
    new TextEncoder().encode("nextonlist-epoch-store-v1"),
    new TextEncoder().encode("epoch-store"),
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

async function persistEpochStore(): Promise<void> {
  if (!session) return;
  try {
    const plain = JSON.stringify({
      accountPubHex: session.pubkeyHex,
      currentEpoch: session.currentEpoch,
      keys: Object.fromEntries(
        [...session.epochKeys.entries()].map(([n, k]) => [String(n), bytesToB64(k)]),
      ),
    });
    const key = await epochStoreCryptoKey(session.devicePriv);
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      key,
      new TextEncoder().encode(plain),
    );
    await kvSet(EPOCH_STORE_KEY, `v1.${bytesToB64(nonce)}.${bytesToB64(new Uint8Array(ct))}`);
  } catch {
    // Best-effort: keys remain fetchable from relays on the next sync.
  }
}

async function loadEpochStore(): Promise<void> {
  if (!session) return;
  try {
    const raw = await kvGet<string>(EPOCH_STORE_KEY);
    if (!raw) return;
    const parts = raw.split(".");
    if (parts[0] !== "v1" || parts.length !== 3) return;
    const key = await epochStoreCryptoKey(session.devicePriv);
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(parts[1]) as BufferSource },
      key,
      b64ToBytes(parts[2]) as BufferSource,
    );
    const stored = JSON.parse(new TextDecoder().decode(pt)) as {
      accountPubHex?: string;
      currentEpoch?: number;
      keys?: Record<string, string>;
    };
    if (stored.accountPubHex !== session.pubkeyHex) return;
    for (const [n, b64] of Object.entries(stored.keys ?? {})) {
      const epoch = Number(n);
      if (!Number.isInteger(epoch) || epoch < 0 || epoch > MAX_DATA_EPOCH) continue;
      try {
        const bytes = b64ToBytes(b64);
        if (bytes.length === 32) session.epochKeys.set(epoch, bytes);
      } catch {
        // Skip malformed entries.
      }
    }
    const wanted =
      typeof stored.currentEpoch === "number" && Number.isInteger(stored.currentEpoch)
        ? stored.currentEpoch
        : 0;
    // Advance only when the key is actually available (root can always derive).
    if (wanted > session.currentEpoch && epochKeyBytes(wanted)) {
      session.currentEpoch = wanted;
    }
  } catch {
    // Missing/corrupt/foreign store: epoch 0 (or vault key) still works.
  }
}

/** Record a distributed epoch key; advances the current epoch when newer. */
export async function learnEpochKey(epoch: number, key: Uint8Array): Promise<void> {
  const s = requireSession();
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > MAX_DATA_EPOCH || key.length !== 32) {
    throw new Error("Invalid epoch key.");
  }
  s.epochKeys.set(epoch, new Uint8Array(key));
  if (epoch > s.currentEpoch) s.currentEpoch = epoch;
  await persistEpochStore();
}

/** Root: move to `epoch` (key derived from the seed). Paired: use learnEpochKey. */
export async function advanceEpoch(epoch: number): Promise<void> {
  requireSession();
  if (!epochKeyBytes(epoch)) {
    throw new Error("This device cannot derive that epoch key (root seed required).");
  }
  session!.currentEpoch = epoch;
  await persistEpochStore();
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
  const user = setSession(
    seed,
    email,
    pubkeyHex,
    device,
    new Map([[0, dataKeyBytesFromSeed(seed)]]),
    0,
  );
  await loadEpochStore();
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
  const dataEpoch = payload.dataKeyB64 ? (payload.dataEpoch ?? 0) : 0;
  const epochKeys = new Map<number, Uint8Array>([
    [dataEpoch, payload.dataKeyB64 ? b64ToBytes(payload.dataKeyB64) : dataKeyBytesFromSeed(seed)],
  ]);
  const user = setSession(seed, payload.email, payload.pubkeyHex, device, epochKeys, dataEpoch);
  await loadEpochStore();
  return user;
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
  const user = setSession(
    seed,
    email,
    pubkeyHex,
    device,
    new Map([[0, dataKeyBytesFromSeed(seed)]]),
    0,
  );
  await loadEpochStore();
  return user;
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
  const seedCopy = new Uint8Array(input.seed);
  const user = setSession(
    seedCopy,
    email,
    pubkeyHex,
    device,
    new Map([[0, dataKeyBytesFromSeed(seedCopy)]]),
    0,
  );
  await loadEpochStore();
  return user;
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
  /** Epoch of the handed-off key (paired after a rotation). Defaults to legacy epoch 0. */
  epoch?: number;
}): Promise<LocalUser> {
  const epoch = input.epoch ?? 0;
  if (
    input.dataKey.length !== 32 ||
    !/^[0-9a-fA-F]{64}$/.test(input.accountPubHex) ||
    !Number.isInteger(epoch) ||
    epoch < 0 ||
    epoch > MAX_DATA_EPOCH
  )
    throw corruptVault();
  const email = input.email.trim().toLowerCase();
  const { payload, device } = payloadWithDevice({
    v: 1,
    seedB64: "",
    dataKeyB64: bytesToB64(input.dataKey),
    dataEpoch: epoch,
    email,
    pubkeyHex: input.accountPubHex,
  });
  await kvSet(VAULT_KEY, await wrapPayload(payload, input.password));
  const user = setSession(
    new Uint8Array(0),
    email,
    input.accountPubHex,
    device,
    new Map([[epoch, new Uint8Array(input.dataKey)]]),
    epoch,
  );
  await loadEpochStore();
  return user;
}

/** Current-epoch account data key copy for secure pairing handoff. Never log or persist outside the vault. */
export function getDataKeyBytes(): Uint8Array | null {
  if (!session) return null;
  const k = epochKeyBytes(session.currentEpoch);
  return k ? new Uint8Array(k) : null;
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

async function dataCryptoKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    raw as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypt bytes for relay publication, always under the current epoch key.
 * Format: v2.<epoch>.<nonceB64>.<ctB64>. Legacy v1.<nonce>.<ct> payloads are
 * epoch 0 and remain decryptable (history stays readable by devices that
 * legitimately hold the epoch-0 key).
 */
export async function encryptWithDataKey(plaintext: Uint8Array): Promise<string> {
  const s = requireSession();
  const raw = epochKeyBytes(s.currentEpoch);
  if (!raw) {
    throw new Error(
      "Encryption key for the current epoch is unavailable (key rotation pending). Sync again or ask the root device to re-distribute keys.",
    );
  }
  const key = await dataCryptoKey(raw);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    key,
    plaintext as BufferSource,
  );
  return `v2.${s.currentEpoch}.${bytesToB64(nonce)}.${bytesToB64(new Uint8Array(ct))}`;
}

export async function decryptWithDataKey(payload: string): Promise<Uint8Array> {
  const parts = payload.split(".");
  let epoch = 0;
  let nonceB64: string | undefined;
  let ctB64: string | undefined;
  if (parts[0] === "v2") {
    epoch = Number(parts[1]);
    nonceB64 = parts[2];
    ctB64 = parts[3];
    if (!Number.isInteger(epoch) || epoch < 0 || epoch > MAX_DATA_EPOCH || !nonceB64 || !ctB64) {
      throw new Error("Unsupported sync payload format.");
    }
  } else if (parts[0] === "v1") {
    nonceB64 = parts[1];
    ctB64 = parts[2];
    if (!nonceB64 || !ctB64) throw new Error("Unsupported sync payload format.");
  } else {
    throw new Error("Unsupported sync payload format.");
  }
  requireSession();
  // Try the tagged epoch first, then every other known key (rollout overlap).
  const candidates: Uint8Array[] = [];
  const seen = new Set<number>();
  for (const e of [epoch, ...session!.epochKeys.keys()]) {
    if (seen.has(e)) continue;
    seen.add(e);
    const k = epochKeyBytes(e);
    if (k) candidates.push(k);
  }
  let nonce: Uint8Array;
  let ct: Uint8Array;
  try {
    nonce = b64ToBytes(nonceB64);
    ct = b64ToBytes(ctB64);
  } catch {
    throw new Error("Unsupported sync payload format.");
  }
  for (const raw of candidates) {
    try {
      const key = await dataCryptoKey(raw);
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce as BufferSource },
        key,
        ct as BufferSource,
      );
      return new Uint8Array(pt);
    } catch {
      // Wrong epoch key — try the next candidate.
    }
  }
  throw new Error("Cannot decrypt payload: this device does not hold the required epoch key.");
}

// Re-exported for tests/callers that need raw signing synchronously.
export { schnorr };
