// Local-first data layer (spec Phase 2). Same React-Query hook surface the UI
// already consumes, now backed by the Automerge document in IndexedDB instead
// of Supabase. Writes apply a CRDT change locally first (offline-capable) and
// persist immediately; synchronization happens in the background (see sync/).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { blobDel, blobGet, blobPut } from "./local-db";
import { currentUser } from "./identity/identity";
import { sanitizeAttachmentName, validateAttachment } from "./attachment-validation";
import { habitLogKey, taskLabelKey, type LocalDoc, type StoredTask } from "./sync/doc";
import { getDocSnapshot, loadDoc, mutateDoc } from "./sync/store";
import type { AppNotification, Attachment, Bucket, Habit, HabitLog, Label, Task } from "./types";

async function snap(): Promise<LocalDoc> {
  await loadDoc();
  return getDocSnapshot();
}

function requireUserId(): string {
  const u = currentUser();
  if (!u) throw new Error("Identity is locked. Unlock to continue.");
  return u.id;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Attach denormalized labels/attachment_count the UI expects. */
function shapeTask(doc: LocalDoc, row: StoredTask): Task {
  const labels: Label[] = [];
  for (const tl of Object.values(doc.taskLabels)) {
    if (tl.task_id === row.id) {
      const label = doc.labels[tl.label_id];
      if (label) labels.push(label);
    }
  }
  let attachment_count = 0;
  for (const a of Object.values(doc.attachments)) if (a.task_id === row.id) attachment_count++;
  const legacyOnHold = row.recurrence === "on_hold";
  return {
    ...row,
    status: legacyOnHold ? "on_hold" : row.status,
    recurrence: legacyOnHold ? null : row.recurrence,
    labels,
    attachment_count,
  };
}

/* ---------------- session & profile ---------------- */

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async () => currentUser(),
    staleTime: 60_000,
  });
}

export function useProfile() {
  return useQuery({
    queryKey: ["profile"],
    queryFn: async () => {
      const doc = await snap();
      return doc.profile;
    },
    staleTime: 30_000,
  });
}

const PROFILE_FIELDS = new Set([
  "display_name",
  "avatar_url",
  "timezone",
  "theme",
  "week_start",
  "urgency_hours",
]);

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const userId = requireUserId();
      const clean = Object.fromEntries(
        Object.entries(patch).filter(([k]) => PROFILE_FIELDS.has(k)),
      );
      await mutateDoc("update profile", (d) => {
        if (!d.profile) {
          d.profile = {
            id: userId,
            display_name: null,
            avatar_url: null,
            timezone: "UTC",
            theme: "system",
            week_start: 1,
            urgency_hours: 24,
          };
        }
        Object.assign(d.profile, clean);
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["profile"] }),
  });
}

/* ---------------- buckets ---------------- */

export function useBuckets() {
  return useQuery({
    queryKey: ["buckets"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.buckets).sort((a, b) => a.position - b.position);
    },
    staleTime: 15_000,
  });
}

export function useBucketMutations() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["buckets"] });

  const create = useMutation({
    mutationFn: async (input: Partial<Bucket>) => {
      const userId = requireUserId();
      const bucket: Bucket = {
        id: crypto.randomUUID(),
        user_id: userId,
        name: input.name ?? "New bucket",
        icon: input.icon ?? "📁",
        color: input.color ?? "#6d3fe0",
        description: input.description ?? null,
        position: input.position ?? 0,
        archived: input.archived ?? false,
        created_at: nowIso(),
      };
      await mutateDoc("create bucket", (d) => {
        d.buckets[bucket.id] = bucket;
      });
      return bucket;
    },
    onSuccess: done,
  });

  const update = useMutation({
    mutationFn: async ({ id, ...patch }: Partial<Bucket> & { id: string }) => {
      await mutateDoc("update bucket", (d) => {
        const b = d.buckets[id];
        if (!b) return;
        if (patch.name !== undefined) b.name = patch.name;
        if (patch.icon !== undefined) b.icon = patch.icon;
        if (patch.color !== undefined) b.color = patch.color;
        if (patch.description !== undefined) b.description = patch.description;
        if (patch.position !== undefined) b.position = patch.position;
        if (patch.archived !== undefined) b.archived = patch.archived;
      });
    },
    onSuccess: done,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      await mutateDoc("delete bucket", (d) => {
        delete d.buckets[id];
        for (const t of Object.values(d.tasks)) {
          if (t.bucket_id === id) delete d.tasks[t.id];
        }
      });
    },
    onSuccess: () => {
      done();
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  return { create, update, remove };
}

/* ---------------- labels ---------------- */

export function useLabels() {
  return useQuery({
    queryKey: ["labels"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.labels).sort((a, b) => a.name.localeCompare(b.name));
    },
    staleTime: 15_000,
  });
}

export function useLabelMutations() {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["labels"] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const create = useMutation({
    mutationFn: async (input: { name: string; color: string }) => {
      const userId = requireUserId();
      const label: Label = { id: crypto.randomUUID(), user_id: userId, ...input };
      await mutateDoc("create label", (d) => {
        d.labels[label.id] = label;
      });
      return label;
    },
    onSuccess: done,
  });
  const update = useMutation({
    mutationFn: async ({ id, ...patch }: { id: string; name?: string; color?: string }) => {
      await mutateDoc("update label", (d) => {
        const l = d.labels[id];
        if (!l) return;
        if (patch.name !== undefined) l.name = patch.name;
        if (patch.color !== undefined) l.color = patch.color;
      });
    },
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await mutateDoc("delete label", (d) => {
        delete d.labels[id];
        for (const key of Object.keys(d.taskLabels)) {
          if (d.taskLabels[key]?.label_id === id) delete d.taskLabels[key];
        }
      });
    },
    onSuccess: done,
  });
  return { create, update, remove };
}

/* ---------------- tasks ---------------- */

export function useTasks(opts: { bucketId?: string; trashed?: boolean } = {}) {
  return useQuery({
    queryKey: ["tasks", opts.bucketId ?? "all", opts.trashed ? "trash" : "live"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.tasks)
        .filter((t) => (opts.trashed ? !!t.deleted_at : !t.deleted_at))
        .filter((t) => !opts.bucketId || t.bucket_id === opts.bucketId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((t) => shapeTask(doc, t));
    },
    staleTime: 0,
  });
}

export function useTask(id: string | undefined) {
  return useQuery({
    enabled: !!id,
    queryKey: ["task", id],
    queryFn: async () => {
      const doc = await snap();
      const row = doc.tasks[id!];
      return row ? shapeTask(doc, row) : null;
    },
  });
}

export interface TaskInput {
  title: string;
  description?: string | null;
  bucket_id?: string | null;
  parent_task_id?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  priority?: string;
  status?: string;
  recurrence?: string | null;
}

export function useTaskMutations() {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["task"] });
    qc.invalidateQueries({ queryKey: ["notifications"] });
  };

  const create = useMutation({
    mutationFn: async ({ labelIds, ...input }: TaskInput & { labelIds?: string[] }) => {
      const userId = requireUserId();
      const doc = await snap();
      for (const lid of labelIds ?? []) {
        if (!doc.labels[lid])
          throw new Error("A label you picked no longer exists. Reopen the task and try again.");
      }
      const ts = nowIso();
      const task: StoredTask = {
        id: crypto.randomUUID(),
        user_id: userId,
        bucket_id: input.bucket_id ?? null,
        parent_task_id: input.parent_task_id ?? null,
        title: input.title,
        description: input.description ?? null,
        start_datetime: input.start_datetime ?? null,
        end_datetime: input.end_datetime ?? null,
        priority: (input.priority as Task["priority"]) ?? "none",
        status: (input.status as Task["status"]) ?? "todo",
        position: 0,
        recurrence: input.recurrence ?? null,
        deleted_at: null,
        completed_at: null,
        created_at: ts,
        updated_at: ts,
      };
      await mutateDoc("create task", (d) => {
        d.tasks[task.id] = task;
        for (const lid of labelIds ?? []) {
          d.taskLabels[taskLabelKey(task.id, lid)] = {
            task_id: task.id,
            label_id: lid,
            user_id: userId,
          };
        }
      });
      return task as Task;
    },
    onSuccess: done,
  });

  const update = useMutation({
    mutationFn: async ({
      id,
      labelIds,
      ...patch
    }: Partial<TaskInput> & {
      id: string;
      labelIds?: string[];
      completed_at?: string | null;
      deleted_at?: string | null;
    }) => {
      const userId = requireUserId();
      await mutateDoc("update task", (d) => {
        const t = d.tasks[id];
        if (!t) throw new Error("Task no longer exists.");
        if (patch.title !== undefined) t.title = patch.title;
        if (patch.description !== undefined) t.description = patch.description;
        if (patch.bucket_id !== undefined) t.bucket_id = patch.bucket_id;
        if (patch.parent_task_id !== undefined) t.parent_task_id = patch.parent_task_id;
        if (patch.start_datetime !== undefined) t.start_datetime = patch.start_datetime;
        if (patch.end_datetime !== undefined) t.end_datetime = patch.end_datetime;
        if (patch.priority !== undefined) t.priority = patch.priority as Task["priority"];
        if (patch.status !== undefined) t.status = patch.status as Task["status"];
        if (patch.recurrence !== undefined) t.recurrence = patch.recurrence;
        if (patch.completed_at !== undefined) t.completed_at = patch.completed_at;
        if (patch.deleted_at !== undefined) t.deleted_at = patch.deleted_at;
        t.updated_at = nowIso();
        if (labelIds) {
          for (const key of Object.keys(d.taskLabels)) {
            if (d.taskLabels[key]?.task_id === id) delete d.taskLabels[key];
          }
          for (const lid of labelIds) {
            if (!d.labels[lid]) throw new Error("A label you picked no longer exists.");
            d.taskLabels[taskLabelKey(id, lid)] = { task_id: id, label_id: lid, user_id: userId };
          }
        }
      });
    },
    onMutate: async (newPatch) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      await qc.cancelQueries({ queryKey: ["task", newPatch.id] });
      const previousTasks = qc.getQueriesData<Task[]>({ queryKey: ["tasks"] });
      const previousSingleTask = qc.getQueryData<Task | null>(["task", newPatch.id]);
      const taskPatch = newPatch as unknown as Partial<Task>;
      qc.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) =>
        old ? old.map((t) => (t.id === newPatch.id ? { ...t, ...taskPatch } : t)) : old,
      );
      if (previousSingleTask) {
        qc.setQueryData<Task | null>(["task", newPatch.id], {
          ...previousSingleTask,
          ...taskPatch,
        });
      }
      return { previousTasks, previousSingleTask };
    },
    onError: (err: Error, _newPatch, context) => {
      console.error("Task update error:", err);
      if (context?.previousTasks)
        context.previousTasks.forEach(([key, value]) => qc.setQueryData(key, value));
      if (context?.previousSingleTask)
        qc.setQueryData(["task", _newPatch.id], context.previousSingleTask);
      toast.error(err?.message || "Failed to update task status");
    },
    onSettled: done,
  });

  const trash = useMutation({
    mutationFn: async (id: string) => {
      await mutateDoc("trash task", (d) => {
        const t = d.tasks[id];
        if (t) t.deleted_at = nowIso();
      });
    },
    onSuccess: done,
  });

  const restore = useMutation({
    mutationFn: async (id: string) => {
      await mutateDoc("restore task", (d) => {
        const t = d.tasks[id];
        if (t) t.deleted_at = null;
      });
    },
    onSuccess: done,
  });

  const destroy = useMutation({
    mutationFn: async (id: string) => {
      const doc = await snap();
      const descendantIds = collectDescendants(doc, id);
      const paths = Object.values(doc.attachments)
        .filter((a) => descendantIds.has(a.task_id))
        .map((a) => a.file_path);
      await mutateDoc("destroy task", (d) => {
        for (const tid of descendantIds) {
          delete d.tasks[tid];
          for (const key of Object.keys(d.taskLabels)) {
            if (d.taskLabels[key]?.task_id === tid) delete d.taskLabels[key];
          }
          for (const a of Object.values(d.attachments)) {
            if (a.task_id === tid) delete d.attachments[a.id];
          }
        }
      });
      for (const p of paths) await blobDel(p);
    },
    onSuccess: done,
  });

  return { create, update, trash, restore, destroy };
}

function collectDescendants(doc: LocalDoc, rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of Object.values(doc.tasks)) {
      if (t.parent_task_id && out.has(t.parent_task_id) && !out.has(t.id)) {
        out.add(t.id);
        grew = true;
      }
    }
  }
  return out;
}

/* ---------------- attachments ---------------- */

export function useAttachments(taskId: string | undefined) {
  return useQuery({
    enabled: !!taskId,
    queryKey: ["attachments", taskId],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.attachments)
        .filter((a) => a.task_id === taskId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
    },
  });
}

export function useAttachmentMutations(taskId: string | undefined) {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["attachments", taskId] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!taskId) throw new Error("Not ready");
      requireUserId();
      const check = validateAttachment(file);
      if (!check.ok) throw new Error(check.error);
      const safeName = sanitizeAttachmentName(file.name);
      const path = `${crypto.randomUUID()}-${safeName}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await blobPut(path, bytes.buffer as ArrayBuffer);
      const { sha256Hex } = await import("./sync/attachments");
      const meta: Attachment = {
        id: crypto.randomUUID(),
        task_id: taskId,
        file_path: path,
        file_name: safeName,
        file_type: file.type,
        file_size: file.size,
        sha256: await sha256Hex(bytes),
        created_at: nowIso(),
      };
      try {
        await mutateDoc("add attachment", (d) => {
          d.attachments[meta.id] = meta;
        });
      } catch (err) {
        await blobDel(path);
        throw err;
      }
    },
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: async (a: Attachment) => {
      await mutateDoc("remove attachment", (d) => {
        delete d.attachments[a.id];
      });
      await blobDel(a.file_path);
    },
    onSuccess: done,
  });
  return { upload, remove };
}

export async function attachmentUrl(path: string): Promise<string | null> {
  const data = await blobGet(path);
  if (!data) return null;
  const doc = await snap().catch(() => undefined);
  const meta = doc ? Object.values(doc.attachments).find((a) => a.file_path === path) : undefined;
  const blob = new Blob([data], { type: meta?.file_type || "application/octet-stream" });
  return URL.createObjectURL(blob);
}

/* ---------------- habits ---------------- */

export function useHabits() {
  return useQuery({
    queryKey: ["habits"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.habits)
        .filter((h) => !h.archived)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
    },
    staleTime: 15_000,
  });
}

export function useHabitLogs() {
  return useQuery({
    queryKey: ["habit_logs"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.habitLogs);
    },
    staleTime: 15_000,
  });
}

export function useHabitMutations() {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["habits"] });
    qc.invalidateQueries({ queryKey: ["habit_logs"] });
  };
  const create = useMutation({
    mutationFn: async (input: { name: string; color: string; frequency: string }) => {
      const userId = requireUserId();
      const habit: Habit = {
        id: crypto.randomUUID(),
        user_id: userId,
        name: input.name,
        color: input.color,
        frequency: input.frequency,
        archived: false,
        created_at: nowIso(),
      };
      await mutateDoc("create habit", (d) => {
        d.habits[habit.id] = habit;
      });
      return habit;
    },
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await mutateDoc("delete habit", (d) => {
        delete d.habits[id];
        for (const key of Object.keys(d.habitLogs)) {
          if (d.habitLogs[key]?.habit_id === id) delete d.habitLogs[key];
        }
      });
    },
    onSuccess: done,
  });
  const toggleDay = useMutation({
    mutationFn: async ({ habitId, date, on }: { habitId: string; date: string; on: boolean }) => {
      const userId = requireUserId();
      const key = habitLogKey(habitId, date);
      await mutateDoc(on ? "log habit day" : "unlog habit day", (d) => {
        if (on) {
          d.habitLogs[key] = { id: crypto.randomUUID(), habit_id: habitId, log_date: date };
        } else {
          delete d.habitLogs[key];
        }
        void userId;
      });
    },
    onSuccess: done,
  });
  return { create, remove, toggleDay };
}

/* ---------------- notifications ---------------- */

export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: async () => {
      const doc = await snap();
      return Object.values(doc.notifications)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 30) as AppNotification[];
    },
    staleTime: 15_000,
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await mutateDoc("mark notifications read", (d) => {
        for (const n of Object.values(d.notifications)) n.read = true;
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
}
