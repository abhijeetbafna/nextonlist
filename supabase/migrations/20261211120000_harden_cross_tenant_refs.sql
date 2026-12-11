-- Harden cross-tenant references (security review 2026-12-11).
--
-- Before this migration every RLS policy only checked the row's own user_id.
-- A signed-in user could therefore point their own rows at OTHER users'
-- buckets/tasks/labels/habits (e.g. a task_labels row linking their task to a
-- victim's label, which the task query then joins and displays in the UI).
-- These policies additionally require every referenced row to belong to the caller.
--
-- Apply with: supabase db push   (NOT applied automatically by this repo change)

-- tasks: bucket and parent task, when set, must be owned by the caller.
DROP POLICY IF EXISTS "own tasks" ON public.tasks;
CREATE POLICY "own tasks" ON public.tasks FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (bucket_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buckets b WHERE b.id = bucket_id AND b.user_id = auth.uid()))
    AND (parent_task_id IS NULL OR EXISTS (
      SELECT 1 FROM public.tasks p WHERE p.id = parent_task_id AND p.user_id = auth.uid()))
  );

-- task_labels: both the task and the label must belong to the caller.
DROP POLICY IF EXISTS "own task labels" ON public.task_labels;
CREATE POLICY "own task labels" ON public.task_labels FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND t.user_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.labels l WHERE l.id = label_id AND l.user_id = auth.uid())
  );

-- attachments: the parent task must belong to the caller.
DROP POLICY IF EXISTS "own attachments" ON public.attachments;
CREATE POLICY "own attachments" ON public.attachments FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND t.user_id = auth.uid())
  );

-- habit_logs: the habit must belong to the caller.
DROP POLICY IF EXISTS "own habit logs" ON public.habit_logs;
CREATE POLICY "own habit logs" ON public.habit_logs FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (SELECT 1 FROM public.habits h WHERE h.id = habit_id AND h.user_id = auth.uid())
  );

-- notifications: the referenced task, when set, must belong to the caller.
DROP POLICY IF EXISTS "own notifications" ON public.notifications;
CREATE POLICY "own notifications" ON public.notifications FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (task_id IS NULL OR EXISTS (
      SELECT 1 FROM public.tasks t WHERE t.id = task_id AND t.user_id = auth.uid()))
  );

-- Storage bucket guardrails, kept in sync with src/lib/attachment-validation.ts.
-- The bucket itself was created outside migrations; create-if-missing keeps
-- fresh environments reproducible and is a no-op (conflict update) otherwise.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'attachments',
  'attachments',
  false,
  10485760,
  ARRAY[
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
    'application/pdf', 'text/plain', 'text/csv', 'text/markdown',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
