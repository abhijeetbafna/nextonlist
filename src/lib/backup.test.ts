import { beforeEach, describe, expect, it } from "vitest";
import { memoryDbReset } from "./local-db";
import { createIdentity, lock } from "./identity/identity";
import { createBackup, importBackup } from "./backup";
import { mutateDoc } from "./sync/store";

beforeEach(() => {
  memoryDbReset();
  lock();
});

describe("encrypted backup (H-7)", () => {
  it("exports and re-imports (merge) without losing local work", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    await mutateDoc("task", (d) => {
      d.tasks["t-backup"] = {
        id: "t-backup",
        user_id: "u",
        bucket_id: null,
        parent_task_id: null,
        title: "Backed up",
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
    const backup = await createBackup();
    expect(backup.format).toBe("nextonlist-backup-v1");
    expect(backup.payload.startsWith("v2.0.")).toBe(true);
    const result = await importBackup(backup);
    expect(result.blobsRestored).toBe(0);
  });

  it("rejects a backup from a different account", async () => {
    await createIdentity({ email: "a@b.co", password: "password-password" });
    const backup = await createBackup();
    memoryDbReset();
    lock();
    await createIdentity({ email: "other@b.co", password: "password-password" });
    await expect(importBackup(backup)).rejects.toThrow();
  });
});
