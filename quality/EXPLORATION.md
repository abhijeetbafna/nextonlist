# Quality Playbook — Exploration (Phase 1, abridged single-pass run)

Project: nextonlist · Playbook: quality-playbook v1.5.6 (Mode A, single-pass;
owner instructed fixes be applied, so Phases 3–5 outputs landed in `src/` directly
rather than as proposed patches) · Date: 2026-12-11
Note: no `docs/`/`reference_docs/` existed before this run (README + Supabase migrations
are the only specs) — **code-only warning applies**: requirements below are derived from
code behaviour, so absence-bugs against unstated intent can still hide.

## Open Exploration Findings

Domain: personal task/habit manager. Authenticated users own buckets, labels, nested
tasks (parent_task_id), attachments (Supabase Storage), habits + logs, notifications.
All data access goes through `src/lib/api.ts` React-Query hooks over a Supabase client;
SSR is TanStack Start (`src/server.ts`, `src/start.ts`) with CSRF + auth-attach middleware;
authorization is delegated to Postgres RLS (`supabase/migrations/2026072816*_*.sql`).

File inventory (from `git ls-files`, 107 files): ~55 app components/hooks/routes in `src/`,
~45 generated shadcn `src/components/ui/*` primitives, 3 migrations, configs. No tests,
no CI, no `typecheck` script existed before this run.

Key risk areas found (see BUGS.md for IDs):
1. `src/routes/auth.tsx` — authentication flow probes account existence with a real
   `signUp()` call (enumeration + creates accounts with a known password).
2. `src/lib/api.ts` — every mutation relies solely on RLS; several writes ignore
   Supabase `error` returns (task_labels, attachment storage ops), so failures are silent.
3. `src/lib/task-utils.ts` — pure domain logic (sort/filter/tree/quick-add) is the most
   testable surface and contained two real bugs (null-date ordering, orphan vanishing).
4. `src/components/task-list.tsx` — renders exactly one nesting level; deeper sub-tasks
   and filtered-out parents disappear.
5. Build hygiene — `tsc` failed at HEAD (`__root.tsx` ErrorComponent typing);
   `eslint .` reported 10,610 problems, 10,603 of them CRLF-vs-Prettier noise burying
   1 real `any` error + 6 warnings; `nitro` declared twice; `zod` direct dep unused;
   both `package-lock.json` and `bun.lock` committed.

## Quality Risks

- Silent write failures (ignored errors) → user thinks labels/attachments saved.
- Orphaned storage objects / dangling attachment rows on partial failure (no transaction across Storage+DB).
- Auth-flow credential probing (see security review HIGH-1).
- Long-tail unbounded queries (`habit_logs` select-all, tasks select-all) — fine now, degrades with data age.
- `[ON_HOLD]` sentinel encoded into `description` text (`src/lib/api.ts shape()`) — fragile;
  a user description starting with that literal is misread. Deferred (needs schema/status-enum migration).
- `localStorage` sessions — XSS-amplifying if a future sink appears. Deferred (see NIST PR.AA).

## Pattern Applicability Matrix (abridged)

| Pattern | Applies? | Notes |
|---|---|---|
| Data-flow/source-sink tracing | Yes | auth email → signUp probe; file name → storage path |
| Error-swallowing audit | Yes | `await supabase...` without error checks (BUG-006) |
| Boundary/null semantics | Yes | sortTasks null dates (BUG-004) |
| Tree/graph integrity | Yes | orphan/cycle parents (BUG-005) |
| Spec-intent verification | Partial | code-only run; README is the only intent source |
| Cross-file consistency | Yes | dual lockfiles, duplicate deps (BUG-008/009) |

## Candidate Bugs for Phase 2

All candidates became BUG-001…BUG-010 in BUGS.md; security findings are in
`docs/security-review-2026-12-11.md` and cross-referenced.
