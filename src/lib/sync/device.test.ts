import { schnorr } from "@noble/curves/secp256k1.js";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import { createIdentity, getSigningSecret, lock } from "../identity/identity";
import {
  buildDeviceCert,
  buildDeviceRevocation,
  buildEnrollmentCert,
  isAuthorizedSigner,
  parseDeviceRegistry,
} from "./device";
import { buildSyncEvent } from "./nostr";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("device certificates (Phase C)", () => {
  it("issues and verifies a root-signed device cert; device-signed events then authorize", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const devicePriv = crypto.getRandomValues(new Uint8Array(32));
    const devicePub = hex(schnorr.getPublicKey(devicePriv));

    const cert = buildDeviceCert({
      rootPriv,
      devicePubHex: devicePub,
      deviceId: "dev-1",
      name: "Laptop",
    });
    const registry = parseDeviceRegistry([cert], created.user.id);
    expect(registry.certs.get(devicePub)?.name).toBe("Laptop");

    const deviceEvent = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: devicePriv,
      docId: "doc-1",
    });
    expect(isAuthorizedSigner(deviceEvent, created.user.id, registry)).toBe(true);

    // Legacy root-signed event still accepted without any cert.
    const legacy = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: rootPriv,
      docId: "doc-1",
    });
    expect(
      isAuthorizedSigner(legacy, created.user.id, parseDeviceRegistry([], created.user.id)),
    ).toBe(true);
  });

  it("rejects uncertified device events and honours revocation", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const devicePriv = crypto.getRandomValues(new Uint8Array(32));
    const devicePub = hex(schnorr.getPublicKey(devicePriv));
    const deviceEvent = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: devicePriv,
      docId: "doc-1",
    });

    expect(
      isAuthorizedSigner(deviceEvent, created.user.id, parseDeviceRegistry([], created.user.id)),
    ).toBe(false);

    const cert = buildDeviceCert({ rootPriv, devicePubHex: devicePub, deviceId: "dev-1" });
    const revoke = buildDeviceRevocation({ rootPriv, devicePubHex: devicePub, deviceId: "dev-1" });
    const registry = parseDeviceRegistry([cert, revoke], created.user.id);
    expect(registry.revoked.has(devicePub)).toBe(true);
    expect(isAuthorizedSigner(deviceEvent, created.user.id, registry)).toBe(false);
  });

  it("chain enrollment: trusted device enrolls next device; post-revocation issuance is rejected", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const devAPriv = crypto.getRandomValues(new Uint8Array(32));
    const devAPub = hex(schnorr.getPublicKey(devAPriv));
    const devBPriv = crypto.getRandomValues(new Uint8Array(32));
    const devBPub = hex(schnorr.getPublicKey(devBPriv));
    const devCPriv = crypto.getRandomValues(new Uint8Array(32));
    const devCPub = hex(schnorr.getPublicKey(devCPriv));

    const rootCertA = buildDeviceCert({
      rootPriv,
      devicePubHex: devAPub,
      deviceId: "dev-a",
      createdAtSec: 900,
    });
    const enrollB = buildEnrollmentCert({
      issuerPriv: devAPriv,
      newDevicePubHex: devBPub,
      newDeviceId: "dev-b",
      createdAtSec: 1000,
    });

    let registry = parseDeviceRegistry([rootCertA, enrollB], created.user.id);
    expect(registry.trusted.has(devBPub)).toBe(true);
    const bEvent = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: devBPriv,
      docId: "doc-1",
      createdAtSec: 1100,
    });
    expect(isAuthorizedSigner(bEvent, created.user.id, registry)).toBe(true);

    // B enrolls C BEFORE B's own revocation at t=2500: chain valid.
    const enrollC = buildEnrollmentCert({
      issuerPriv: devBPriv,
      newDevicePubHex: devCPub,
      newDeviceId: "dev-c",
      createdAtSec: 1500,
    });
    const revokeB = buildDeviceRevocation({
      rootPriv,
      devicePubHex: devBPub,
      deviceId: "dev-b",
      createdAtSec: 2500,
    });
    registry = parseDeviceRegistry([rootCertA, enrollB, enrollC, revokeB], created.user.id);
    expect(registry.trusted.has(devCPub)).toBe(true);
    // But B's own events after t=2500 are rejected; before it they pass.
    const bLate = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: devBPriv,
      docId: "doc-1",
      createdAtSec: 3000,
    });
    expect(isAuthorizedSigner(bLate, created.user.id, registry)).toBe(false);
    const bEarly = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: devBPriv,
      docId: "doc-1",
      createdAtSec: 2000,
    });
    expect(isAuthorizedSigner(bEarly, created.user.id, registry)).toBe(true);
  });

  it("revoked device cannot re-enroll itself with a fresh key after revocation", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const rootPriv = getSigningSecret()!;
    const devAPriv = crypto.getRandomValues(new Uint8Array(32));
    const devAPub = hex(schnorr.getPublicKey(devAPriv));
    const newPriv = crypto.getRandomValues(new Uint8Array(32));
    const newPub = hex(schnorr.getPublicKey(newPriv));

    const rootCertA = buildDeviceCert({
      rootPriv,
      devicePubHex: devAPub,
      deviceId: "dev-a",
      createdAtSec: 900,
    });
    const revoke = buildDeviceRevocation({
      rootPriv,
      devicePubHex: devAPub,
      deviceId: "dev-a",
      createdAtSec: 2000,
    });
    // Compromised A tries to enroll its fresh key AFTER revocation.
    const selfEnroll = buildEnrollmentCert({
      issuerPriv: devAPriv,
      newDevicePubHex: newPub,
      newDeviceId: "dev-a2",
      createdAtSec: 3000,
    });

    const registry = parseDeviceRegistry([rootCertA, revoke, selfEnroll], created.user.id);
    expect(registry.trusted.has(newPub)).toBe(false);
    const forgedEvent = buildSyncEvent({
      encryptedPayload: "v1.x.y",
      signingPriv: newPriv,
      docId: "doc-1",
    });
    expect(isAuthorizedSigner(forgedEvent, created.user.id, registry)).toBe(false);
  });

  it("rejects a cert signed by someone else", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const strangerPriv = crypto.getRandomValues(new Uint8Array(32));
    const devicePub = hex(schnorr.getPublicKey(crypto.getRandomValues(new Uint8Array(32))));
    const forged = buildDeviceCert({
      rootPriv: strangerPriv,
      devicePubHex: devicePub,
      deviceId: "dev-x",
    });
    expect(parseDeviceRegistry([forged], created.user.id).certs.size).toBe(0);
  });
});
