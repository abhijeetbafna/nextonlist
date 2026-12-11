// Legacy Supabase export importer (audit H-8). Input is a JSON object with
// table-shaped arrays (see docs/MIGRATION.md for the export SQL). Import is
// merge-only and idempotent: records whose id already exists locally are
// skipped, never overwritten. Attachment *bytes* cannot be imported this way
// (they lived in Supabase Storage) — metadata imports and blobs stay missing
// until re-uploaded; that limitation is surfaced in the result counts.

import type { LocalDoc } from "./sync/doc";
import { habitLogKey, taskLabelKey } from "./sync/doc";

export interface LegacyExport {
  profiles?: Record<string, unknown>[];
  buckets?: Record<string, unknown>[];
  labels?: Record<string, unknown>[];
  tasks?: Record<string, unknown>[];
  task_labels?: Record<string, unknown>[];
  attachments?: Record<string, unknown>[];
  habits?: Record<string, unknown>[];
  habit_logs?: Record<string, unknown>[];
  notifications?: Record<string, unknown>[];
}

export interface ImportCounts {
  buckets: number;
  labels: number;
  tasks: number;
  taskLabels: number;
  habits: number;
  habitLogs: number;
  notifications: number;
  attachmentsMetaOnly: number;
  skippedExisting: number;
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const bool = (v: unknown, fallback = false): boolean => (typeof v === "boolean" ? v : fallback);
const nullableStr = (v: unknown): string | null => (typeof v === "string" ? v : null);

function rows(data: LegacyExport, key: keyof LegacyExport): Record<string, unknown>[] {
  const v = data[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`Legacy export field "${key}" must be an array.`);
  return v.filter((r) => r !== null && typeof r === "object") as Record<string, unknown>[];
}

/**
 * Apply a legacy export onto a doc draft. Throws on structurally invalid
 * input before mutating anything when the top-level shape is wrong; per-row
 * problems (missing id) skip that row.
 */
export function importLegacyExport(
  draft: LocalDoc,
  data: LegacyExport,
  userId: string,
): ImportCounts {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Legacy export must be a JSON object of table arrays.");
  }
  const counts: ImportCounts = {
    buckets: 0,
    labels: 0,
    tasks: 0,
    taskLabels: 0,
    habits: 0,
    habitLogs: 0,
    notifications: 0,
    attachmentsMetaOnly: 0,
    skippedExisting: 0,
  };

  for (const r of rows(data, "buckets")) {
    const id = str(r.id);
    if (!id) continue;
    if (draft.buckets[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.buckets[id] = {
      id,
      user_id: userId,
      name: str(r.name, "Bucket"),
      icon: str(r.icon, "📁"),
      color: str(r.color, "#6d3fe0"),
      description: nullableStr(r.description),
      position: num(r.position),
      archived: bool(r.archived),
      created_at: str(r.created_at, new Date().toISOString()),
    };
    counts.buckets++;
  }
  for (const r of rows(data, "labels")) {
    const id = str(r.id);
    if (!id) continue;
    if (draft.labels[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.labels[id] = {
      id,
      user_id: userId,
      name: str(r.name, "Label"),
      color: str(r.color, "#6d3fe0"),
    };
    counts.labels++;
  }
  for (const r of rows(data, "tasks")) {
    const id = str(r.id);
    if (!id || !str(r.title)) continue;
    if (draft.tasks[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.tasks[id] = {
      id,
      user_id: userId,
      bucket_id: nullableStr(r.bucket_id),
      parent_task_id: nullableStr(r.parent_task_id),
      title: str(r.title),
      description: nullableStr(r.description),
      start_datetime: nullableStr(r.start_datetime),
      end_datetime: nullableStr(r.end_datetime),
      priority: (["urgent", "high", "medium", "low", "none"].includes(str(r.priority))
        ? str(r.priority)
        : "none") as LocalDoc["tasks"][string]["priority"],
      status: (["todo", "in_progress", "done"].includes(str(r.status))
        ? str(r.status)
        : "todo") as LocalDoc["tasks"][string]["status"],
      position: num(r.position),
      recurrence: nullableStr(r.recurrence),
      deleted_at: nullableStr(r.deleted_at),
      completed_at: nullableStr(r.completed_at),
      created_at: str(r.created_at, new Date().toISOString()),
      updated_at: str(r.updated_at, new Date().toISOString()),
    };
    counts.tasks++;
  }
  for (const r of rows(data, "task_labels")) {
    const taskId = str(r.task_id),
      labelId = str(r.label_id);
    if (!taskId || !labelId) continue;
    const key = taskLabelKey(taskId, labelId);
    if (draft.taskLabels[key]) {
      counts.skippedExisting++;
      continue;
    }
    draft.taskLabels[key] = { task_id: taskId, label_id: labelId, user_id: userId };
    counts.taskLabels++;
  }
  for (const r of rows(data, "attachments")) {
    const id = str(r.id);
    if (!id || !str(r.task_id) || !str(r.file_path)) continue;
    if (draft.attachments[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.attachments[id] = {
      id,
      task_id: str(r.task_id),
      file_path: str(r.file_path),
      file_name: str(r.file_name, "file"),
      file_type: nullableStr(r.file_type),
      file_size: typeof r.file_size === "number" ? r.file_size : null,
      created_at: str(r.created_at, new Date().toISOString()),
    };
    counts.attachmentsMetaOnly++;
  }
  for (const r of rows(data, "habits")) {
    const id = str(r.id);
    if (!id) continue;
    if (draft.habits[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.habits[id] = {
      id,
      user_id: userId,
      name: str(r.name, "Habit"),
      color: str(r.color, "#10b981"),
      frequency: str(r.frequency, "daily"),
      archived: bool(r.archived),
      created_at: str(r.created_at, new Date().toISOString()),
    } as LocalDoc["habits"][string];
    counts.habits++;
  }
  for (const r of rows(data, "habit_logs")) {
    const habitId = str(r.habit_id),
      date = str(r.log_date);
    if (!habitId || !date) continue;
    const key = habitLogKey(habitId, date);
    if (draft.habitLogs[key]) {
      counts.skippedExisting++;
      continue;
    }
    draft.habitLogs[key] = {
      id: str(r.id, crypto.randomUUID()),
      habit_id: habitId,
      log_date: date,
    };
    counts.habitLogs++;
  }
  for (const r of rows(data, "notifications")) {
    const id = str(r.id);
    if (!id) continue;
    if (draft.notifications[id]) {
      counts.skippedExisting++;
      continue;
    }
    draft.notifications[id] = {
      id,
      task_id: nullableStr(r.task_id),
      type: str(r.type, "info"),
      title: str(r.title, ""),
      body: nullableStr(r.body),
      read: bool(r.read),
      created_at: str(r.created_at, new Date().toISOString()),
    };
    counts.notifications++;
  }
  // Profile: only fill when absent (never overwrite current preferences).
  const profileRow = rows(data, "profiles")[0];
  if (profileRow && !draft.profile) {
    draft.profile = {
      id: userId,
      display_name: nullableStr(profileRow.display_name),
      avatar_url: nullableStr(profileRow.avatar_url),
      timezone: str(profileRow.timezone, "UTC"),
      theme: str(profileRow.theme, "system"),
      week_start: num(profileRow.week_start, 1),
      urgency_hours: num(profileRow.urgency_hours, 24),
    };
  }
  return counts;
}
