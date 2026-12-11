# Coverage Matrix

| Req | Evidence | Status |
|-----|----------|--------|
| REQ-001 | `src/routes/_authenticated/route.tsx` beforeLoad guard (pre-existing) | ✅ manual/code |
| REQ-002, REQ-004 | `src/routes/auth.tsx` — probes removed, generic copy | ✅ code review |
| REQ-003 | `src/routes/auth.tsx` ≥12 gate (sign-up/update) | ✅ code review |
| REQ-005 | `sortTasks` + `cmpDate`; tests `due_asc/due_desc undated last` | ✅ tested |
| REQ-006 | `buildTree` orphan promotion; test `promotes tasks whose parent is missing` | ✅ tested |
| REQ-007 | `parseQuickAdd` tests (priority/labels/5pm, empty fallback) | ✅ tested |
| REQ-008 | `src/lib/api.ts` label insert/delete error checks (BUG-006) | ✅ code review |
| REQ-009 | `filterTasks` tests (search, open-status) | ✅ tested |
| REQ-010, REQ-011 | `attachment-validation` tests + api.ts cleanup logic | ✅ tested (pure part) |
| REQ-012 | Migration `20261211120000_harden_cross_tenant_refs.sql` | ⚠️ written, **not applied** (`supabase db push` pending) |
| REQ-013 | `stripServerFields` + profile whitelist in `src/lib/api.ts` | ✅ code review |
| REQ-014 | `.gitignore` + `.env.example`; `git ls-files .env` empty | ✅ verified |
| REQ-015 | CI workflow; local lint/typecheck/test/build/audit all green | ✅ verified |
| REQ-016 | `bun.lock` removed; `package-lock.json` only | ✅ verified |

Automated tests: 14 (2 files, `src/lib/*.test.ts`, Vitest). No component/E2E tests yet — see BUGS.md deferred list.
