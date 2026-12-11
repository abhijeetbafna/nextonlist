import { beforeEach, describe, expect, it } from "vitest";
import { kvGet, kvSet, memoryDbReset } from "../local-db";
import { changeDoc, decodeDoc, docSnapshot, encodeDoc, type StoredTask } from "./doc";
import {
  ensureSeeded,
  exportDocBytes,
  getDocSnapshot,
  loadDoc,
  mutateDoc,
  unloadDoc,
} from "./store";

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

function task(id: string): StoredTask {
  return {
    id,
    user_id: "u",
    bucket_id: null,
    parent_task_id: null,
    title: `Task ${id}`,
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
}

beforeEach(() => {
  unloadDoc();
  memoryDbReset();
});

describe("store resilience (audit C-2, C-3, M-2)", () => {
  it("quarantines a corrupt snapshot and starts fresh instead of bricking", async () => {
    await kvSet("automerge-doc-v1", "not-a-valid-automerge-snapshot");
    const doc = await loadDoc();
    expect(docSnapshot(doc).tasks).toEqual({});
    const reloaded = docSnapshot(await loadDoc());
    expect(reloaded.profile).toBeNull();
  });

  it("merge-on-persist preserves another tab's writes instead of overwriting", async () => {
    await loadDoc();
    await mutateDoc("tab1 task", (d) => {
      d.tasks["t1"] = task("t1");
    });
    // Simulate tab 2: it loaded t1, added t2, and persisted after us.
    const tab2Base = await decodeDoc(await exportDocBytes());
    const tab2 = await changeDoc(tab2Base, "tab2 task", (d) => {
      d.tasks["t2"] = task("t2");
    });
    await kvSet("automerge-doc-v1", b64(await encodeDoc(tab2)));
    // Tab 1 (this module's in-memory doc) adds t3 and persists.
    await mutateDoc("tab1 task 3", (d) => {
      d.tasks["t3"] = task("t3");
    });
    const snap = getDocSnapshot();
    expect(Object.keys(snap.tasks).sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("reseeds cleanly when the stored doc belongs to a different account", async () => {
    await ensureSeeded("user-a", "a@example.com");
    await mutateDoc("a task", (d) => {
      d.tasks["ta"] = task("ta");
    });
    await ensureSeeded("user-b", "b@example.com");
    const snap = getDocSnapshot();
    expect(snap.profile?.id).toBe("user-b");
    expect(snap.meta.docId).toBe("user-b");
    expect(snap.tasks["ta"]).toBeUndefined();
  });
});
