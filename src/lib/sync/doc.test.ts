import { describe, expect, it } from "vitest";
import {
  changeDoc,
  createDoc,
  decodeDoc,
  docSnapshot,
  encodeDoc,
  getHeads,
  mergeDocs,
  taskLabelKey,
  type StoredTask,
} from "./doc";

function task(id: string, title: string): StoredTask {
  return {
    id,
    user_id: "u1",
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
}

describe("automerge document engine", () => {
  it("creates an empty doc and round-trips through save/load", async () => {
    const doc = await changeDoc(await createDoc(), "add task", (d) => {
      d.tasks["t1"] = task("t1", "First");
    });
    const loaded = await decodeDoc(await encodeDoc(doc));
    expect(docSnapshot(loaded).tasks["t1"]?.title).toBe("First");
    expect(await getHeads(loaded)).toEqual(await getHeads(doc));
  });

  it("merges concurrent offline edits without losing either task (spec §2.4 scenario)", async () => {
    const base = await changeDoc(await createDoc(), "seed", (d) => {
      d.tasks["t0"] = task("t0", "Base");
    });
    const deviceA = await decodeDoc(await encodeDoc(base));
    const deviceB = await decodeDoc(await encodeDoc(base));

    const a2 = await changeDoc(deviceA, "A offline", (d) => {
      d.tasks["ta"] = task("ta", "From A");
      d.tasks["t0"].title = "Edited by A";
    });
    const b2 = await changeDoc(deviceB, "B offline", (d) => {
      d.tasks["tb"] = task("tb", "From B");
    });

    const merged = await mergeDocs(a2, b2);
    const snap = docSnapshot(merged);
    expect(Object.keys(snap.tasks).sort()).toEqual(["t0", "ta", "tb"]);
    expect(snap.tasks["t0"]?.title).toBe("Edited by A");

    // Idempotent re-merge and symmetry for these disjoint writes.
    const merged2 = await mergeDocs(merged, a2);
    expect(Object.keys(docSnapshot(merged2).tasks).sort()).toEqual(["t0", "ta", "tb"]);
  });

  it("records deletions as CRDT deletes that propagate on merge", async () => {
    const base = await changeDoc(await createDoc(), "seed", (d) => {
      d.tasks["t1"] = task("t1", "Gone soon");
    });
    const other = await decodeDoc(await encodeDoc(base));
    const deleted = await changeDoc(base, "delete t1", (d) => {
      delete d.tasks["t1"];
    });
    const merged = await mergeDocs(deleted, other);
    expect(docSnapshot(merged).tasks["t1"]).toBeUndefined();
  });

  it("keys task-label links deterministically", () => {
    expect(taskLabelKey("t1", "l1")).toBe("t1:l1");
  });
});
