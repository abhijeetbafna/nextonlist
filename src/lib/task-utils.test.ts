import { describe, expect, it } from "vitest";
import { buildTree, filterTasks, parseQuickAdd, sortTasks } from "./task-utils";
import type { Task as AppTask } from "./types";

function task(overrides: Partial<AppTask> = {}): AppTask {
  return {
    id: overrides.id ?? "t1",
    user_id: "u1",
    bucket_id: null,
    parent_task_id: null,
    title: "Task",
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
    ...overrides,
  };
}

describe("sortTasks", () => {
  const a = task({ id: "a", end_datetime: "2026-01-03T00:00:00.000Z" });
  const b = task({ id: "b", end_datetime: "2026-01-01T00:00:00.000Z" });
  const undated = task({ id: "undated", end_datetime: null });

  it("due_asc puts undated tasks last", () => {
    expect(sortTasks([undated, a, b], "due_asc").map((t) => t.id)).toEqual(["b", "a", "undated"]);
  });

  it("due_desc puts undated tasks last (regression: Infinity used to put them first)", () => {
    expect(sortTasks([undated, a, b], "due_desc").map((t) => t.id)).toEqual(["a", "b", "undated"]);
  });

  it("does not mutate the input array", () => {
    const input = [a, b];
    sortTasks(input, "due_asc");
    expect(input.map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("buildTree", () => {
  it("promotes tasks whose parent is missing from the set to roots (no silent vanishing)", () => {
    const parent = task({ id: "p" });
    const child = task({ id: "c", parent_task_id: "p" });
    const orphan = task({ id: "o", parent_task_id: "missing" });

    const { roots, childrenOf } = buildTree([parent, child, orphan]);

    expect(roots.map((t) => t.id)).toEqual(["p", "o"]);
    expect(childrenOf("p").map((t) => t.id)).toEqual(["c"]);
  });
});

describe("filterTasks", () => {
  it("filters by search across title and description, case-insensitively", () => {
    const tasks = [
      task({ id: "1", title: "Write report", description: null }),
      task({ id: "2", title: "Other", description: "Report details" }),
      task({ id: "3", title: "Nope", description: null }),
    ];
    const out = filterTasks(tasks, {
      labelIds: [],
      priorities: [],
      status: "all",
      search: "REPORT",
    });
    expect(out.map((t) => t.id)).toEqual(["1", "2"]);
  });

  it("open filter excludes done tasks", () => {
    const tasks = [task({ id: "1", status: "todo" }), task({ id: "2", status: "done" })];
    const out = filterTasks(tasks, { labelIds: [], priorities: [], status: "open", search: "" });
    expect(out.map((t) => t.id)).toEqual(["1"]);
  });
});

describe("parseQuickAdd", () => {
  it("extracts priority, labels and due words", () => {
    const parsed = parseQuickAdd("Submit report tomorrow 5pm #work !high");
    expect(parsed.title).toBe("Submit report");
    expect(parsed.priority).toBe("high");
    expect(parsed.labelNames).toEqual(["work"]);
    expect(parsed.end_datetime).not.toBeNull();
    const due = new Date(parsed.end_datetime!);
    expect(due.getHours()).toBe(17);
  });

  it("falls back to an untitled task for empty input", () => {
    expect(parseQuickAdd("   ").title).toBe("Untitled task");
  });
});
