# Migration — Supabase → local-first

## Supabase dependency inventory (Phase 1 audit, 2026-12-11)

| Touchpoint | Was | Replacement |
|---|---|---|
| `src/integrations/supabase/client.ts` | browser client, localStorage session | **deleted** → `identity.ts` vault + in-memory session |
| `client.server.ts` (`supabaseAdmin`) | service-role client, never imported by app code | **deleted** (was dead code) |
| `auth-middleware.ts` / `auth-attacher.ts` | TanStack serverFn auth + token attach | **deleted**; `start.ts` now registers only error + CSRF middleware |
| `types.ts` (generated DB types) | `Database` type | **deleted**; app types in `src/lib/types.ts` unchanged |
| `src/lib/api.ts` | all CRUD via PostgREST + Storage signed URLs | **rewritten** on Automerge doc + IndexedDB blobs (same hook signatures) |
| `src/routes/auth.tsx` | Supabase Auth (signUp/signIn/reset) | **rewritten**: create+phrase, unlock, restore-by-phrase |
| `src/routes/index.tsx` | session redirect via `getSession/onAuthStateChange` | in-memory `currentUser()` check |
| `src/routes/_authenticated/route.tsx` | `auth.getUser()` guard | `currentUser()` guard |
| `app-shell.tsx`, `settings.tsx` | `auth.signOut()` | `lock()` + `unloadDoc()` |
| Env `VITE_SUPABASE_*`, `SUPABASE_*` | required | **none required** (`.env.example` documents this) |
| `@supabase/supabase-js` dep | direct dependency | **removed** (`package.json`) |
| `supabase/migrations/*`, `config.toml` | schema/RLS/storage policies | **retained in repo as legacy reference** (not deleted, per spec §8 "do not delete the existing Supabase project or its data") |

Schema mapping (old → new): profiles→doc.profile; buckets/labels/tasks→doc maps;
task_labels→doc.taskLabels; habits/habit_logs→doc maps; notifications→doc map;
attachments rows→doc.attachments, bytes→IndexedDB `attachmentBlobs` (local only).
Old DB behaviors preserved in `api.ts`: per-user scoping (now trivially local),
default Personal/Work buckets on signup (`ensureSeeded`), task trash/restore/destroy
with cascade-to-descendants, habit unique-per-day, `[ON_HOLD]` sentinel replaced by
a real stored status.

## Phases (spec §8) — status

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository audit + inventory | ✅ this file + ARCHITECTURE.md |
| 2 | IndexedDB + local repository, UI preserved | ✅ `local-db.ts`, `sync/store.ts`, `api.ts` rewrite |
| 3 | Cryptographic identity (generate/unlock/restore/change-password/lock) | ✅ `identity.ts` + tests |
| 4 | Automerge engine + persistence + concurrent-merge tests | ✅ `sync/doc.ts` + tests |
| 5 | Nostr: relay config, encrypted events, publish/fetch/merge, outage handling | ✅ incremental + snapshot-compaction transport, device-signed events (`sync/nostr.ts`, `sync/sync.ts`) |
| 6 | WebRTC + QR pairing + enrollment | ✅ implemented in UI (`sync/webrtc.ts`, Settings + auth pairing screens); needs a two-browser manual test — see TESTING.md |
| 7 | Device management, revocation, backup/restore workflows | ✅ device certs/revocation, encrypted backup export/import, legacy import (below) |
| 8 | Supabase removal from code/deps/env/docs | ✅ code/deps/env; migrations retained as legacy reference (above) |

## Data migration for existing users (important, honest limits)

Existing Supabase data is **not** read automatically (the legacy project is
untouched), but the app now ships a validated importer
(Settings → "Import legacy Supabase export", `src/lib/migrate-supabase.ts`):
merge-only and idempotent (existing ids are skipped, never overwritten).
To export from the legacy project, run in the Supabase SQL editor (adjust the
user filter) and save each result as-is into one JSON object:

```sql
select json_agg(row_to_json(t)) from (
  select * from public.tasks where user_id = '<your-user-uuid>') t;
-- repeat per table: buckets, labels, task_labels, habits, habit_logs, notifications, attachments, profiles
```

Combine into `{ "tasks": [...], "buckets": [...], ... }` and import the file.
Attachment *metadata* imports; the bytes lived in Supabase Storage and are not
carried over (re-upload if needed) — the importer reports this count honestly.
Nothing in the legacy project is modified or deleted by importing.

Restoring on a new device today: phrase → identity → empty doc → sync pull merges
any relay snapshots for that account (none exist for a brand-new identity, so a
fresh workspace is seeded). Once a device has synced, its snapshot on relays is
what a later device recovers.
