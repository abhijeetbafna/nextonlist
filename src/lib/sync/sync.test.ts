import { beforeEach, describe, expect, it } from "vitest";
import { schnorr } from "@noble/curves/secp256k1.js";
import { memoryDbReset } from "../local-db";
import { createIdentity, lock } from "../identity/identity";
import { buildSyncEvent, verifySyncEvent } from "./nostr";
import {
  assertInviteUsable,
  consumeInviteNonce,
  createPairingInvite,
  parsePairingInvite,
  unwrapSeedWithPrivkey,
  wrapSeedForPubkey,
} from "./pairing";
import {
  applyEncodedChanges,
  changeDoc,
  createDoc,
  decodeDoc,
  docSnapshot,
  encodeChangesSince,
  encodeDoc,
  getHeads,
} from "./doc";
import { secp256k1 } from "@noble/curves/secp256k1.js";

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("nostr sync events", () => {
  it("builds signed, verifiable events scoped to the doc id", async () => {
    const created = await createIdentity({ email: "a@b.co", password: "password-password" });
    const { getSigningSecret } = await import("../identity/identity");
    const priv = getSigningSecret()!;
    const ev = buildSyncEvent({ encryptedPayload: "v1.x.y", signingPriv: priv, docId: "doc-1" });
    expect(verifySyncEvent(ev, created.user.id, "doc-1")).toBe(true);
    expect(verifySyncEvent(ev, created.user.id, "other-doc")).toBe(false);
    expect(verifySyncEvent(ev, "00".repeat(32), "doc-1")).toBe(false);
    // Signature verifies against the Schnorr pubkey derived from the secret.
    const pub = schnorr.getPublicKey(priv);
    expect([...pub].map((b) => b.toString(16).padStart(2, "0")).join("")).toBe(created.user.id);
  });
});

describe("pairing invites + seed wrapping", () => {
  it("round-trips an invite code and rejects expired/garbage codes", () => {
    const { code } = createPairingInvite("ab".repeat(32), undefined, 1_000_000);
    expect(parsePairingInvite(code, 1_000_000).pubkeyHex).toBe("ab".repeat(32));
    expect(() => parsePairingInvite(code, 1_000_000 + 11 * 60 * 1000)).toThrowError(/expired/);
    expect(() => parsePairingInvite("!!!not-base64!!!")).toThrowError(/isn't valid/);
  });

  it("enforces single-use invites (replay rejected after consumption)", async () => {
    const { invite } = createPairingInvite("cd".repeat(32));
    await assertInviteUsable(invite);
    await consumeInviteNonce(invite.nonceHex);
    await expect(assertInviteUsable(invite)).rejects.toThrow(/already been used/);
  });

  it("wraps a seed to a device pubkey and unwraps with the device privkey", async () => {
    const devicePriv = crypto.getRandomValues(new Uint8Array(32));
    const devicePub = secp256k1.getPublicKey(devicePriv, true);
    const devicePubHex = [...devicePub].map((b) => b.toString(16).padStart(2, "0")).join("");
    const seed = crypto.getRandomValues(new Uint8Array(64));
    const wrapped = await wrapSeedForPubkey(seed, devicePubHex);
    // No plaintext seed material in the wrapped payload.
    expect(wrapped.ctB64).not.toContain(Buffer.from(seed).toString("base64").slice(0, 16));
    const unwrapped = await unwrapSeedWithPrivkey(wrapped, devicePriv);
    expect([...unwrapped]).toEqual([...seed]);
  });
});

describe("incremental change transport", () => {
  it("applies changes since known heads onto an ancestor doc (convergence)", async () => {
    const base = await createDoc();
    const baseHeads = await getHeads(base);
    const changed = await changeDoc(base, "offline edits", (d) => {
      d.tasks["tx"] = {
        id: "tx",
        user_id: "u",
        bucket_id: null,
        parent_task_id: null,
        title: "Inc task",
        description: null,
        start_datetime: null,
        end_datetime: null,
        priority: "none",
        status: "todo",
        position: 0,
        recurrence: null,
        deleted_at: null,
        completed_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      };
    });
    const ancestor = await decodeDoc(await encodeDoc(base));
    const inc = await encodeChangesSince(changed, baseHeads);
    const applied = await applyEncodedChanges(ancestor, inc);
    expect(docSnapshot(applied).tasks["tx"]?.title).toBe("Inc task");
    expect([...(await getHeads(applied))].sort()).toEqual([...(await getHeads(changed))].sort());
  });
});
