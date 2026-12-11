# Secret History Audit — Git History Exposure Review

Date: 2026-12-11. Scope: all 18 commits reachable from all refs (`git log --all`),
historical `.env` contents, and currently tracked files.

## Findings

1. **`.env` was committed once, with a publishable key only.**
   - Introduced in commit `83ea1e3`; no other commit ever added it.
   - Keys present: `SUPABASE_PROJECT_ID`, `SUPABASE_URL`, and
     `SUPABASE_PUBLISHABLE_KEY` (+ `VITE_…` duplicates). The publishable key
     value is 48 chars, class "other" (not a JWT `eyJ…`, not `sb_publishable_*`).
   - **No `service_role` / `sb_secret_` value was ever committed.** History
     matches for those strings are code references (`process.env.…` reads),
     SQL `GRANT … TO service_role`, and old audit prose — no secret literals.
   - Untracked and removed from HEAD in `2f69e57`; `.env` is gitignored and
     `.env.example` carries placeholders only. Current tracked tree: zero
     hits for `sb_secret_`, `sk_live_`, private-key headers, or AWS key shapes.

2. **Residual exposure:** the historical publishable key remains readable in
   commit `83ea1e3` objects forever (any clone/fork). Supabase publishable
   (anon) keys are meant to ship in clients and are gated by RLS, so severity
   is low — but the key proves a live project id/URL and should not stay valid.

## Required owner actions (cannot be done from this repo)

- **Rotate or retire the old Supabase project.** The app no longer uses
  Supabase at all (local-first migration, `2f69e57`). Cleanest: delete the
  old Supabase project in the dashboard. Otherwise rotate the publishable
  key under Settings → API. Rotation instantly invalidates the historical
  key everywhere, including old clones.
- History rewrite (`git filter-repo` + force-push) was evaluated and is
  **not recommended** for a publishable-only exposure once rotated: it
  rewrites every commit SHA (invalidating `2f69e57` and all clones) to remove
  a credential that rotation already neutralizes. Revisit only if a
  privileged secret is ever found in history — then purge **and** rotate.

## Preventive controls added

- `.gitignore` covers `.env*` (except `.env.example`).
- CI secret scanning: `gitleaks` job in `.github/workflows/ci.yml` scans the
  push/PR range on every change. If it ever flags the historical blob above,
  allowlist that single fingerprint in `.gitleaksignore` (the key is rotated
  per this audit) rather than weakening the scan.
- Existing CI already runs `npm audit --audit-level=high`; Dependabot
  (`.github/dependabot.yml`) now proposes weekly npm + Actions updates.

## Verification commands (re-runnable)

```powershell
git log --all --oneline -- .env            # commits touching .env
git ls-tree -r HEAD --name-only | Select-String '^\.env$'   # must be empty
git grep -I -n -E 'sb_secret_|sk_live_|BEGIN .*PRIVATE KEY' -- . ':!docs' ':!quality'
```
