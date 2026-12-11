import { beforeEach, describe, expect, it } from "vitest";
import { kvGet, kvSet, memoryDbReset } from "../local-db";
import {
  changePassword,
  createIdentity,
  decryptWithDataKey,
  encryptWithDataKey,
  getDataKeyBytes,
  getSigningSecret,
  hasRootKey,
  lock,
  restoreFromDataKey,
  seedFromPhrase,
  dataKeyBytesFromSeed,
  unlock,
} from "./identity";

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("vault hardening (audit H-1, M-3)", () => {
  it("changePassword preserves identity; old password stops working", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "old-password-12" });
    lock();
    await changePassword("old-password-12", "new-password-34");
    await expect(unlock({ email: "a@b.co", password: "old-password-12" })).rejects.toMatchObject({
      code: "WRONG_PASSWORD",
    });
    const again = await unlock({ email: "a@b.co", password: "new-password-34" });
    expect(again.id).toBe(created.user.id);
  });

  it("rejects a tampered vault with absurd KDF iterations instead of hanging", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    lock();
    const vault = (await kvGet<Record<string, unknown>>("identity-vault-v1"))!;
    await kvSet("identity-vault-v1", { ...vault, iterations: 100_000_000 });
    await expect(unlock({ email: "a@b.co", password: "password-password" })).rejects.toMatchObject({
      code: "CORRUPT_VAULT",
    });
  });

  it("rejects a vault with a flipped ciphertext byte (no silent corruption)", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    lock();
    const vault = (await kvGet<Record<string, unknown>>("identity-vault-v1"))!;
    const ct = vault.ctB64 as string;
    const flipped = (ct[0] === "A" ? "B" : "A") + ct.slice(1);
    await kvSet("identity-vault-v1", { ...vault, ctB64: flipped });
    await expect(unlock({ email: "a@b.co", password: "password-password" })).rejects.toMatchObject({
      code: "WRONG_PASSWORD",
    });
  });

  it("rejects malformed base64 in the vault as CORRUPT_VAULT, not a raw throw", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    lock();
    const vault = (await kvGet<Record<string, unknown>>("identity-vault-v1"))!;
    await kvSet("identity-vault-v1", { ...vault, saltB64: "!!!not-base64!!!" });
    await expect(unlock({ email: "a@b.co", password: "password-password" })).rejects.toMatchObject({
      code: "CORRUPT_VAULT",
    });
  });

  it("paired device (data-key only) syncs data but holds no root key", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const dataKey = getDataKeyBytes()!;
    const payload = await encryptWithDataKey(new TextEncoder().encode("pairing-era payload"));
    const rootPub = created.user.id;

    // Fresh device: enroll from data key only (what pairing now transfers).
    memoryDbReset();
    lock();
    const paired = await restoreFromDataKey({
      dataKey,
      accountPubHex: rootPub,
      email: "a@b.co",
      password: "paired-password-1",
    });
    expect(paired.id).toBe(rootPub);
    expect(hasRootKey()).toBe(false);
    expect(getSigningSecret()).toBeNull();
    // Can decrypt payloads the root device encrypted...
    expect(new TextDecoder().decode(await decryptWithDataKey(payload))).toBe("pairing-era payload");
    // ...and the data key equals the phrase-derived key (same account data capability).
    const phraseKey = dataKeyBytesFromSeed(seedFromPhrase(created.mnemonic));
    expect([...phraseKey]).toEqual([...dataKey]);
  });

  it("uses a fresh AES-GCM nonce per data-key encryption", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    const plain = new TextEncoder().encode("same plaintext");
    const a = await encryptWithDataKey(plain);
    const b = await encryptWithDataKey(plain);
    expect(a).not.toBe(b);
    expect(new TextDecoder().decode(await decryptWithDataKey(b))).toBe("same plaintext");
  });
});
