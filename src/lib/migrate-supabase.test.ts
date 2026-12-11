import { describe, expect, it } from "vitest";
import type { LocalDoc } from "./sync/doc";
import { importLegacyExport } from "./migrate-supabase";

function emptyDoc(): LocalDoc {
  return {
    tasks: {},
    buckets: {},
    labels: {},
    taskLabels: {},
    attachments: {},
    habits: {},
    habitLogs: {},
    notifications: {},
    profile: null,
    meta: { docId: "d", createdAt: "" },
  };
}

describe("legacy Supabase import (H-8)", () => {
  it("imports rows, normalizes enums, and is idempotent (skips existing ids)", () => {
    const doc = emptyDoc();
    const data = {
      buckets: [
        {
          id: "b1",
          name: "Home",
          icon: "🏠",
          color: "#fff",
          position: 0,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      tasks: [
        {
          id: "t1",
          title: "Legacy task",
          status: "in_progress",
          priority: "high",
          bucket_id: "b1",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        {
          id: "t2",
          title: "Bad enums",
          status: "bogus",
          priority: "bogus",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        { title: "missing id" },
      ],
      task_labels: [{ task_id: "t1", label_id: "l1" }],
      labels: [{ id: "l1", name: "work", color: "#f00" }],
    };
    const first = importLegacyExport(doc, data, "user-1");
    expect(first.tasks).toBe(2);
    expect(first.taskLabels).toBe(1);
    expect(doc.tasks["t2"]?.status).toBe("todo");
    expect(doc.tasks["t2"]?.priority).toBe("none");

    const second = importLegacyExport(doc, data, "user-1");
    expect(second.tasks).toBe(0);
    expect(second.skippedExisting).toBeGreaterThan(0);
  });

  it("rejects structurally invalid exports", () => {
    expect(() => importLegacyExport(emptyDoc(), null as never, "u")).toThrow(/JSON object/);
    expect(() => importLegacyExport(emptyDoc(), { tasks: "nope" } as never, "u")).toThrow(
      /must be an array/,
    );
  });
});
