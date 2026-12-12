import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "../local-db";
import { createIdentity, lock } from "../identity/identity";
import { docSnapshot } from "../sync/doc";
import { ensureSeeded, loadDoc, mutateDoc } from "../sync/store";
import {
  applyCloudRestore,
  createCloudBackup,
  downloadAndPreview,
  getProviderStatus,
  listCloudBackups,
  PROVIDERS,
  saveTokenSet,
  setCloudSettings,
} from "./engine";
import { createPkcePair, parseImplicitFragment } from "./oauth";
import {
  isBackupManifestName,
  parseManifest,
  type CloudBackupInfo,
  type CloudProvider,
} from "./types";
import type { AnyBackupFile } from "../backup";

/** In-memory fake provider: same interface, no network. */
class FakeProvider implements CloudProvider {
  id = "google-drive" as const;
  name = "Fake Drive";
  description = "test";
  clientIdLabel = "Client ID";
  setupHint = "n/a";
  implicitTokenFlow = true;
  store = new Map<string, Uint8Array>();
  uploads = 0;

  buildAuthorizeUrl(): string {
    return "https://example.invalid/auth";
  }
  async validateToken(): Promise<{ label: string }> {
    return { label: "fake@example.com" };
  }
  async listBackups(): Promise<CloudBackupInfo[]> {
    const infos: CloudBackupInfo[] = [];
    for (const [name, bytes] of this.store) {
      if (!isBackupManifestName(name)) continue;
      const info = parseManifest(bytes, name);
      if (info) infos.push({ ...info, manifestId: name });
    }
    return infos.sort((a, b) => b.generation - a.generation);
  }
  async upload(_token: string, name: string, bytes: Uint8Array): Promise<string> {
    await new Promise((r) => setTimeout(r, 10));
    this.uploads++;
    this.store.set(name, new Uint8Array(bytes));
    return name;
  }
  async download(_token: string, id: string): Promise<Uint8Array> {
    const bytes = this.store.get(id);
    if (!bytes) throw new Error(`missing ${id}`);
    return new Uint8Array(bytes);
  }
  async deleteBackup(_token: string, id: string): Promise<void> {
    this.store.delete(id);
  }
}

const fake = new FakeProvider();
const realGoogle = PROVIDERS["google-drive"];

async function seedTask(id: string, title: string) {
  await mutateDoc("seed", (d) => {
    d.tasks[id] = {
      id,
      user_id: "u",
      bucket_id: null,
      parent_task_id: null,
      title,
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
}

async function connectFake(expiresAt = Date.now() + 3600_000) {
  PROVIDERS["google-drive"] = fake;
  await saveTokenSet("google-drive", { accessToken: "fake-token", expiresAt });
}

beforeEach(async () => {
  memoryDbReset();
  lock();
  fake.store.clear();
  fake.uploads = 0;
  PROVIDERS["google-drive"] = fake;
  const created = await createIdentity({ email: "a@b.co", password: "password-password" });
  await ensureSeeded(created.user.id, "a@b.co");
});

describe("cloud backup engine (fake provider)", () => {
  it("uploads only encrypted payloads (no plaintext task titles)", async () => {
    await seedTask("t1", "SecretTaskTitleXYZ");
    await connectFake();
    const info = await createCloudBackup("google-drive");
    expect(info.generation).toBe(1);
    const stored = [...fake.store.values()].map((b) => new TextDecoder().decode(b)).join("\n");
    expect(stored).not.toContain("SecretTaskTitleXYZ");
    const file = JSON.parse(new TextDecoder().decode(fake.store.get(info.name)!)) as AnyBackupFile;
    expect(file.format).toBe("nextonlist-backup-v2");
    expect(file.payload.startsWith("v2.")).toBe(true);
  });

  it("previews, detects conflicts, and merge-restores", async () => {
    await seedTask("t1", "Alpha");
    await connectFake();
    const info = await createCloudBackup("google-drive");

    // Local divergence after backup + delete the backed-up task locally.
    await mutateDoc("edit", (d) => {
      d.tasks["t1"].title = "Alpha edited locally";
    });
    const { file, preview } = await downloadAndPreview("google-drive", info);
    expect(preview.preview.taskCount).toBe(1);
    expect(preview.conflict).toBe(true);

    await applyCloudRestore("google-drive", file, "merge");
    const snap = docSnapshot(await loadDoc());
    expect(snap.tasks["t1"]).toBeTruthy(); // merge keeps local work
  });

  it("replace restore drops local-only data; cross-account replace is refused", async () => {
    await seedTask("t1", "Alpha");
    await connectFake();
    const info = await createCloudBackup("google-drive");
    await seedTask("t2", "LocalOnly");
    const { file } = await downloadAndPreview("google-drive", info);
    await applyCloudRestore("google-drive", file, "replace");
    let snap = docSnapshot(await loadDoc());
    expect(snap.tasks["t1"]).toBeTruthy();
    expect(snap.tasks["t2"]).toBeUndefined();

    // Same backup under a different account must refuse replace.
    memoryDbReset();
    lock();
    const other = await createIdentity({ email: "other@b.co", password: "password-password" });
    await ensureSeeded(other.user.id, "other@b.co");
    PROVIDERS["google-drive"] = fake;
    // Refused at decryption (different account key) before any doc swap.
    await expect(applyCloudRestore("google-drive", file, "replace")).rejects.toThrow(
      /different account|does not hold/,
    );
    snap = docSnapshot(await loadDoc());
    expect(snap.tasks["t1"]).toBeUndefined();
  });

  it("rejects tampered backups via SHA-256 mismatch", async () => {
    await seedTask("t1", "Alpha");
    await connectFake();
    const info = await createCloudBackup("google-drive");
    const original = fake.store.get(info.name)!;
    fake.store.set(info.name, new Uint8Array([...original.slice(0, 20), 0, ...original.slice(21)]));
    await expect(downloadAndPreview("google-drive", info)).rejects.toThrow(/integrity/);
  });

  it("prunes to the latest 10 versions", async () => {
    await connectFake();
    for (let i = 0; i < 12; i++) {
      await seedTask(`t${i}`, `Task ${i}`);
      await createCloudBackup("google-drive");
    }
    const listed = await listCloudBackups("google-drive");
    expect(listed).toHaveLength(10);
    expect(listed[0].generation).toBe(12);
  });

  it("honors includeAttachments=false in the manifest/preview", async () => {
    await seedTask("t1", "Alpha");
    await connectFake();
    await setCloudSettings({ includeAttachments: false });
    const info = await createCloudBackup("google-drive");
    expect(info.includesAttachments).toBe(false);
    const { preview } = await downloadAndPreview("google-drive", info);
    expect(preview.preview.includesAttachments).toBe(false);
    expect(preview.preview.blobCount).toBe(0);
  });

  it("single-flights concurrent backup triggers", async () => {
    await seedTask("t1", "Alpha");
    await connectFake();
    const [a, b] = await Promise.all([
      createCloudBackup("google-drive"),
      createCloudBackup("google-drive"),
    ]);
    expect(a.generation).toBe(b.generation);
    expect(a.name).toBe(b.name);
  });

  it("expired token without refresh reports reconnect-needed and refuses upload", async () => {
    await connectFake(Date.now() - 1000);
    const status = await getProviderStatus("google-drive");
    expect(status.connected).toBe(false);
    expect(status.needsReconnect).toBe(true);
    await expect(createCloudBackup("google-drive")).rejects.toThrow(/Not connected/);
  });
});

describe("oauth helpers", () => {
  it("PKCE challenge is base64url(SHA-256(verifier))", async () => {
    const { verifier, challenge } = await createPkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const expected = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(challenge).toBe(expected);
  });

  it("parses implicit-flow redirect fragments", () => {
    const set = parseImplicitFragment("#access_token=abc123&expires_in=3599&token_type=Bearer");
    expect(set?.accessToken).toBe("abc123");
    expect(set!.expiresAt).toBeGreaterThan(Date.now());
    expect(parseImplicitFragment("#error=access_denied")).toBeNull();
  });
});

// Restore the real provider module-wide after tests.
PROVIDERS["google-drive"] = realGoogle;
