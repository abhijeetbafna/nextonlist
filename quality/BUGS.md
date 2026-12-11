# Consolidated Bugs — 2026-12-11 run

All items below were fixed in this working tree unless marked **Deferred**.
Security-only findings are detailed in `docs/security-review-2026-12-11.md` (S-refs).

| ID | Severity | Summary | Fix |
|----|----------|---------|-----|
| BUG-001 | HIGH (S: auth) | Sign-in/reset probed account existence via dummy `signUp()` with known password `TempCheckPassword999!`; created real accounts for unknown emails | Probes removed; generic reset copy; generic sign-in errors (`src/routes/auth.tsx`) |
| BUG-002 | MEDIUM | 6-character password minimum | ≥12 for sign-up/update; sign-in exempt (`src/routes/auth.tsx`) |
| BUG-003 | HIGH (S: secrets) | `.env` tracked in git; `.gitignore` lacked env rules | Untracked; ignore rules + `.env.example` |
| BUG-004 | MEDIUM | `sortTasks` due_desc/start_desc put undated tasks **first** (null → +Infinity) | `cmpDate` keeps nulls last both directions; regression test |
| BUG-005 | MEDIUM | `buildTree` dropped tasks whose parent was filtered/trashed/missing | Orphans promoted to roots; test |
| BUG-006 | MEDIUM | Ignored Supabase errors: task_labels insert/delete (silent label loss), attachment storage remove, attachment insert orphaning storage objects | Errors thrown (optimistic rollback covers tasks); cleanup on insert failure (`src/lib/api.ts`) |
| BUG-007 | LOW | `tsc --noEmit` failed: `__root.tsx` ErrorComponent param typed `{error: Error}` vs router's `unknown` | `ErrorComponentProps` type; added `npm run typecheck` |
| BUG-008 | LOW | `eslint .` = 10,610 problems (10,603 CRLF/Prettier) hiding 1 real `no-explicit-any` (`settings.tsx:663`, state typed `unknown`) | `.prettierrc endOfLine:auto` + `eslint --fix`; `Bucket \| null` state. Result: 0 errors, 6 known shadcn warnings |
| BUG-009 | LOW | Duplicate `nitro` (deps+devDeps); unused direct `zod@3` with high advisory; dual lockfiles (`bun.lock` + `package-lock.json`) | nitro dev-only; zod removed; `bun.lock` deleted; `npm audit fix` → 0 vulns |
| BUG-010 | MEDIUM (S: upload) | Attachments: no type/size validation, unsanitized filename in storage path, no `accept` | `src/lib/attachment-validation.ts` + `accept=` + bucket limits migration; tests |

## Deferred (documented, not fixed this run)

- D-1 `[ON_HOLD]` sentinel in description text — needs a real status/enum migration; risky to half-fix.
- D-2 TaskList renders one nesting level only; deeper sub-tasks invisible in list view (visible via task page/tree counts). Needs recursive rendering work.
- D-3 Unbounded queries (`habit_logs`, tasks) — add pagination/index review before data volume makes it bite.
- D-4 `localStorage` sessions → cookie sessions migration (see NIST PR.AA).
- D-5 Live-DB actions: `supabase db push`, probe-account purge, dashboard password minimum, CSP nonce tightening.
- D-6 6 shadcn `react-refresh/only-export-components` warnings (`button`, `badge`, `form`, `navigation-menu`, `sidebar`, `toggle`) — intentional upstream pattern; leave.

## Verification (TDD-style red→green evidence)

- Baseline HEAD: `tsc` 1 error; `eslint` 10,610 problems; `npm audit` 15 vulns; no tests existed.
- After fixes: `npm run lint` 0 errors / 6 warnings · `npm run typecheck` clean ·
  `npm test` 14/14 pass (new `src/lib/task-utils.test.ts`, `src/lib/attachment-validation.test.ts`) ·
  `npm run build` succeeds · `npm audit` 0 vulnerabilities.
- New tests encode BUG-004/005/010 regressions (they fail against the old logic by construction:
  due_desc nulls-first, orphan dropped, `.exe` accepted).
