import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import {
  advanceEpoch,
  createIdentity,
  decryptWithDataKey,
  deriveEpochKey,
  encryptWithDataKey,
  getCurrentEpoch,
  getDataKeyBytes,
  learnEpochKey,
  lock,
  restoreFromDataKey,
  unlock,
} from "./identity";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("data-key rotation on revocation", () => {
  it("a device holding only the old epoch key cannot decrypt post-rotation data", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const epoch0Key = getDataKeyBytes()!;
    const epoch0Payload = await encryptWithDataKey(enc("epoch-0 secret"));
    expect(epoch0Payload.startsWith("v2.0.")).toBe(true);

    // Root rotates (as revokeDevice does) and publishes epoch 1.
    const epoch1Key = deriveEpochKey(1)!;
    await advanceEpoch(1);
    expect(getCurrentEpoch()).toBe(1);
    const epoch1Payload = await encryptWithDataKey(enc("epoch-1 secret"));
    expect(epoch1Payload.startsWith("v2.1.")).toBe(true);
    expect(epoch1Key.length).toBe(32);

    // Simulate the revoked paired device: it holds only epoch 0.
    memoryDbReset();
    lock();
    await restoreFromDataKey({
      dataKey: epoch0Key,
      accountPubHex: created.user.id,
      email: "a@b.co",
      password: "paired-password-1",
    });
    expect(getCurrentEpoch()).toBe(0);
    // History under epoch 0 stays readable (it was encrypted before rotation)…
    expect(dec(await decryptWithDataKey(epoch0Payload))).toBe("epoch-0 secret");
    // …but data encrypted after rotation is not.
    await expect(decryptWithDataKey(epoch1Payload)).rejects.toThrow(/does not hold/);

    // Once the new key is legitimately distributed (wrap → learn), it opens.
    await learnEpochKey(1, epoch1Key);
    expect(getCurrentEpoch()).toBe(1);
    expect(dec(await decryptWithDataKey(epoch1Payload))).toBe("epoch-1 secret");
  });

  it("learned epoch keys survive lock/unlock via the encrypted epoch store", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const epoch0Key = getDataKeyBytes()!;
    const epoch1Key = deriveEpochKey(1)!;
    await advanceEpoch(1);
    const epoch1Payload = await encryptWithDataKey(enc("after rotation"));

    memoryDbReset();
    lock();
    await restoreFromDataKey({
      dataKey: epoch0Key,
      accountPubHex: created.user.id,
      email: "a@b.co",
      password: "paired-password-1",
    });
    await learnEpochKey(1, epoch1Key);

    lock();
    await unlock({ email: "a@b.co", password: "paired-password-1" });
    expect(getCurrentEpoch()).toBe(1);
    expect(dec(await decryptWithDataKey(epoch1Payload))).toBe("after rotation");
  });

  it("root devices derive every epoch from the seed after phrase restore", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const phraseKeyAt1 = deriveEpochKey(1)!;
    await advanceEpoch(1);
    const payload = await encryptWithDataKey(enc("root epoch-1"));

    // Fresh device, phrase restore only — no wrap needed for root derivation.
    const { restoreFromPhrase } = await import("./identity");
    const mnemonic = created.mnemonic;
    memoryDbReset();
    lock();
    await restoreFromPhrase({
      phrase: mnemonic,
      email: "a@b.co",
      password: "restored-password-1",
    });
    expect([...deriveEpochKey(1)!]).toEqual([...phraseKeyAt1]);
    expect(dec(await decryptWithDataKey(payload))).toBe("root epoch-1");
  });

  it("legacy v1 payloads (epoch 0) still decrypt", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    expect(created.user.id).toHaveLength(64);
    // Hand-build a v1 payload with the epoch-0 key via WebCrypto directly.
    const key = await crypto.subtle.importKey(
      "raw",
      getDataKeyBytes()! as BufferSource,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      key,
      enc("legacy") as BufferSource,
    );
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
    const legacy = `v1.${b64(nonce)}.${b64(new Uint8Array(ct))}`;
    expect(dec(await decryptWithDataKey(legacy))).toBe("legacy");
  });
});
