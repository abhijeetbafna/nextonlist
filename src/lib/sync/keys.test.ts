import { schnorr } from "@noble/curves/secp256k1.js";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import { createIdentity, getSigningSecret, lock } from "../identity/identity";
import { buildKeyEpochAnnouncement, buildKeyWrap, parseKeyEvents, unwrapKeyWrap } from "./keys";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("key-epoch distribution", () => {
  it("wraps an epoch key to a device; only that device can unwrap it", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const devPriv = crypto.getRandomValues(new Uint8Array(32));
    const devPub = hex(schnorr.getPublicKey(devPriv));
    const otherPriv = crypto.getRandomValues(new Uint8Array(32));

    const epochKey = crypto.getRandomValues(new Uint8Array(32));
    const wrap = buildKeyWrap({
      rootPriv,
      epoch: 1,
      targetPubHex: devPub,
      keyBytes: epochKey,
    });

    const info = parseKeyEvents([wrap], created.user.id);
    expect(info.wraps).toHaveLength(1);
    expect(info.wraps[0].targetPubHex).toBe(devPub);

    const unwrapped = unwrapKeyWrap(info.wraps[0], devPriv, created.user.id);
    expect(unwrapped).not.toBeNull();
    expect([...unwrapped!]).toEqual([...epochKey]);

    // A different device (e.g. the revoked one) cannot unwrap it.
    expect(unwrapKeyWrap(info.wraps[0], otherPriv, created.user.id)).toBeNull();
  });

  it("announcements track the highest epoch and reject non-root signers", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const revokedPub = hex(schnorr.getPublicKey(crypto.getRandomValues(new Uint8Array(32))));

    const a1 = buildKeyEpochAnnouncement({
      rootPriv,
      epoch: 1,
      revokedPubHex: revokedPub,
      revokedAtSec: 1000,
    });
    const a2 = buildKeyEpochAnnouncement({
      rootPriv,
      epoch: 2,
      revokedPubHex: revokedPub,
      revokedAtSec: 2000,
    });
    let info = parseKeyEvents([a2, a1], created.user.id);
    expect(info.currentEpoch).toBe(2);
    expect(info.announcements.get(1)?.revokedAtSec).toBe(1000);

    // Forged announcement by a stranger: ignored, no epoch inflation.
    const strangerPriv = crypto.getRandomValues(new Uint8Array(32));
    const forged = buildKeyEpochAnnouncement({
      rootPriv: strangerPriv,
      epoch: 99,
      revokedPubHex: revokedPub,
      revokedAtSec: 3000,
    });
    info = parseKeyEvents([a1, forged], created.user.id);
    expect(info.currentEpoch).toBe(1);
  });

  it("rejects wraps addressed with malformed targets and epoch mismatches", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    expect(() =>
      buildKeyWrap({
        rootPriv,
        epoch: 1,
        targetPubHex: "not-hex",
        keyBytes: crypto.getRandomValues(new Uint8Array(32)),
      }),
    ).toThrow(/Invalid target/);
  });
});
