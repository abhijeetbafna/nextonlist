# Requirements (derived, code-only run)

Derived from README features + code behaviour during Phase 1 exploration.
IDs are stable for coverage tracing (see COVERAGE_MATRIX.md).

## Authentication & session
- REQ-001: Unauthenticated users hitting `/_authenticated/*` are redirected to `/auth`.
- REQ-002: Sign-in accepts valid email/password; failures never reveal whether the
  account exists, and sign-in/reset never create accounts as a side effect.
- REQ-003: New passwords (sign-up, reset completion) are ≥ 12 characters; legacy
  shorter passwords remain usable for sign-in only.
- REQ-004: Password reset requests always show the same confirmation copy.

## Tasks
- REQ-005: Tasks sort by due/start date with undated tasks last in both directions.
- REQ-006: Sub-tasks whose parent is absent from the current result set remain visible
  (promoted to roots) rather than vanishing.
- REQ-007: Quick-add parses `!priority`, `#label`, day words and am/pm times.
- REQ-008: Label changes on a task either fully persist or surface an error (no silent loss).
- REQ-009: Status filtering/search behaves over title+description, case-insensitively.

## Attachments
- REQ-010: Only allowlisted file types ≤ 10 MB can be uploaded; filenames are sanitized
  before becoming storage paths.
- REQ-011: A failed attachment metadata insert does not leave an orphan storage object;
  a failed storage removal does not delete the metadata row.

## Data protection
- REQ-012: Every table's RLS restricts rows to their owner, including referenced rows
  (bucket/parent/label/task/habit) — enforced by migration (see security review MEDIUM-1).
- REQ-013: Profile/bucket/label/task updates cannot modify `id`/`user_id`/timestamps.
- REQ-014: Secrets live only in gitignored env files; `.env.example` documents variables.

## Engineering quality
- REQ-015: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` pass;
  `npm audit` reports no vulnerabilities that `audit fix` can address within semver.
- REQ-016: A single lockfile (`package-lock.json`) is authoritative.
