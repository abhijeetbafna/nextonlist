import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import {
  createIdentity,
  dataKeyBytesFromSeed,
  decryptWithDataKey,
  encryptWithDataKey,
  lock,
  mnemonicFromEntropy,
  pubkeyHexFromSeed,
  restoreFromPhrase,
  schnorr,
  seedFromPhrase,
  signingPrivFromSeed,
  unlock,
  validatePhrase,
} from "./identity";

const ZERO_128_PHRASE =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
// BIP39 seed for ZERO_128_PHRASE (empty passphrase) — standard test vector.
const EXPECTED_SEED_HEX =
  "5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4";
const EXPECTED_PUBKEY_HEX = "28cf1a772e57a526bdd817f47e2468d2606a5f6347029ebb2ba5cdeb1a6f8935";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("recovery phrase + derivation (documented test vectors)", () => {
  it("maps all-zero 128-bit entropy to the known BIP39 phrase", () => {
    expect(mnemonicFromEntropy(new Uint8Array(16))).toBe(ZERO_128_PHRASE);
  });

  it("derives the standard BIP39 seed and our domain-separated pubkey", () => {
    const seed = seedFromPhrase(ZERO_128_PHRASE);
    expect(hex(seed)).toBe(EXPECTED_SEED_HEX);
    expect(pubkeyHexFromSeed(seed)).toBe(EXPECTED_PUBKEY_HEX);
  });

  it("keeps signing and data keys separate (domain separation)", () => {
    const seed = seedFromPhrase(ZERO_128_PHRASE);
    expect(hex(signingPrivFromSeed(seed))).not.toBe(hex(dataKeyBytesFromSeed(seed)));
  });

  it("produces schnorr-signable keys (Nostr identity)", () => {
    const seed = seedFromPhrase(ZERO_128_PHRASE);
    const priv = signingPrivFromSeed(seed);
    const msg = new TextEncoder().encode("nextonlist");
    expect(schnorr.verify(schnorr.sign(msg, priv), msg, schnorr.getPublicKey(priv))).toBe(true);
  });

  it("rejects invalid checksums and garbage phrases", () => {
    expect(
      validatePhrase(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon",
      ),
    ).toBe(false);
    expect(validatePhrase("not a phrase at all")).toBe(false);
    expect(() => seedFromPhrase("abandon ".repeat(12))).toThrowError(/isn't valid/);
  });

  it("normalizes case and whitespace on restore input", () => {
    expect(
      validatePhrase(
        "  ABANDON   abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon About ",
      ),
    ).toBe(true);
  });
});

describe("vault lifecycle", () => {
  it("creates, locks, and unlocks with the right password", async () => {
    const created = await createIdentity({
      email: "User@Example.com",
      password: "correct horse battery staple",
    });
    expect(created.user.email).toBe("user@example.com");
    expect(created.npub.startsWith("npub1")).toBe(true);
    expect(created.mnemonic.split(" ")).toHaveLength(24);

    lock();
    const unlocked = await unlock({
      email: "user@example.com",
      password: "correct horse battery staple",
    });
    expect(unlocked.id).toBe(created.user.id);
  });

  it("rejects a wrong password and a mismatched email", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    lock();
    await expect(unlock({ email: "a@b.co", password: "wrong-password-123" })).rejects.toMatchObject(
      {
        code: "WRONG_PASSWORD",
      },
    );
    await expect(
      unlock({ email: "other@b.co", password: "password-password" }),
    ).rejects.toMatchObject({
      code: "EMAIL_MISMATCH",
    });
  });

  it("restores the same identity from the recovery phrase on a fresh device", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "first-password-1" });
    memoryDbReset();
    lock();
    const restored = await restoreFromPhrase({
      phrase: created.mnemonic,
      email: "a@b.co",
      password: "second-password-2",
    });
    expect(restored.id).toBe(created.user.id);
    lock();
    await expect(unlock({ email: "a@b.co", password: "second-password-2" })).resolves.toMatchObject(
      {
        id: created.user.id,
      },
    );
  });

  it("round-trips data-key encryption and refuses while locked", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    const payload = await encryptWithDataKey(new TextEncoder().encode("sync-me"));
    expect(payload.startsWith("v2.0.")).toBe(true);
    expect(new TextDecoder().decode(await decryptWithDataKey(payload))).toBe("sync-me");
    lock();
    await expect(encryptWithDataKey(new Uint8Array(1))).rejects.toThrowError(/locked/);
  });
});
