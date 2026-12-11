import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import { createIdentity, lock } from "../identity/identity";
import {
  assembleAttachment,
  buildChunkEvent,
  joinChunks,
  sha256Hex,
  splitChunks,
} from "./attachments";

beforeEach(() => {
  memoryDbReset();
  lock();
});

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe("attachment chunking + integrity", () => {
  it("splits and rejoins bytes losslessly, including the empty file", () => {
    const data = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 31) % 251);
    expect(joinChunks(splitChunks(data, 4096))).toEqual(data);
    expect(joinChunks(splitChunks(new Uint8Array(0)))).toEqual(new Uint8Array(0));
  });

  it("matches the known SHA-256 vector for 'abc'", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("assembles verified chunks and rejects tampering/missing chunks", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    const { getDeviceSigningSecret } = await import("../identity/identity");
    const priv = getDeviceSigningSecret()!;
    const data = new TextEncoder().encode("hello attachment world");
    const sha = await sha256Hex(data);
    const chunks = splitChunks(data, 8);
    const events = chunks.map((c, i) =>
      buildChunkEvent({
        encryptedChunk: b64(c),
        metaId: "m1",
        index: i,
        total: chunks.length,
        sha256: sha,
        signingPriv: priv,
      }),
    );
    const bytes = await assembleAttachment(events, "m1", sha, async (p) => fromB64(p));
    expect(new TextDecoder().decode(bytes)).toBe("hello attachment world");

    await expect(
      assembleAttachment(events.slice(1), "m1", sha, async (p) => fromB64(p)),
    ).rejects.toThrow(/Missing chunk/);
    await expect(
      assembleAttachment(events, "m1", "00".repeat(32), async (p) => fromB64(p)),
    ).rejects.toThrow(/integrity/);
  });
});
