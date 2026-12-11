# Quality Constitution — NextOnList (abridged)

Fitness-to-purpose: a silent data-loss bug (label/attachment) is worse than a crash;
a confusing auth message must never leak account existence; undated tasks must never
outrank dated ones in due-date views.

Rules:
1. No new direct dependencies without checking `npm audit` and exact versions in the single lockfile.
2. Every Supabase write must check and surface `error` — no bare `await supabase...` mutations.
3. Pure logic (task-utils, validation) gets a unit test in the same change; regressions get named tests.
4. `npm run lint && npm run typecheck && npm test && npm run build` must pass before merge (CI enforces).
5. Secrets only via gitignored `.env`; publishable keys are public only because RLS is on — if a table ever lacks RLS, treat the key as compromised.
6. Generated shadcn `ui/` primitives: style-only changes via prettier; the 6 fast-refresh warnings are accepted debt, listed in BUGS.md D-6.
7. Coverage theater is prohibited: tests assert user-visible behaviour (ordering, visibility, rejection), not implementation mocks of Supabase.

Coverage targets: 100% of `src/lib/task-utils.ts` exported functions and
`src/lib/attachment-validation.ts` (pure modules). Component/E2E testing is future work (D-list).
