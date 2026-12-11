# NIST CSF 2.0 Maturity Assessment — NextOnList

Assessment date: 2026-12-11
Assessor: code-only evidence review (this repository) — **not** an organization-wide
assessment. No stakeholder interviews, dashboard, or infrastructure access were in scope,
so Govern/Respond/Recover categories are scored on repo evidence only and default to
Tier 1 where the repo is silent. Treat this as the Phase-2 "Current Profile" draft from
the skill workflow, to be validated with the project owner.

## Scoring Guide

| Tier | Name | Criteria |
|------|------|----------|
| 1 | Partial | Ad hoc; limited awareness; no formal process |
| 2 | Risk-Informed | Management-approved; inconsistent application |
| 3 | Repeatable | Formal policies; consistent implementation; metrics |
| 4 | Adaptive | Continuous improvement; real-time; advanced automation |

## Current Profile (pre-fix evidence) and Target Profile

### GOVERN (GV) — Current avg 1.0 → Target 2.0

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| GV.OC Organizational Context | 1 | 2 | 1 | No security policy/risk statement in repo; README describes product only |
| GV.RM Risk Management Strategy | 1 | 2 | 1 | No risk register or appetite statement exists |
| GV.RR Roles & Responsibilities | 1 | 2 | 1 | Single-author repo (abhijeetbafna); no CODEOWNERS/RACI |
| GV.PO Policy | 1 | 3 | 2 | No security policy doc; this assessment + security review are the first |
| GV.OV Oversight | 1 | 2 | 1 | No scheduled reviews; no CI existed before this change |
| GV.SC Supply Chain Risk Mgmt | 2 | 3 | 1 | Lockfiles committed, but dual npm+bun.lock drift and 15 audit vulns pre-fix; npm-only + audit gate now |

### IDENTIFY (ID) — Current avg 1.3 → Target 2.3

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| ID.AM Asset Management | 2 | 3 | 1 | `git ls-files` inventory is clean (107 files); Supabase project config minimal (`supabase/config.toml` has only project_id) |
| ID.RA Risk Assessment | 1 | 2 | 1 | First assessment is this one; no prior threat model |
| ID.IM Improvement | 1 | 3 | 2 | No improvement tracking pre-fix; CI + quality artifacts added this run |

### PROTECT (PR) — Current avg 1.6 → Target 2.8

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| PR.AA Identity & Access Control | 2 | 3 | 1 | Strong base: RLS per-user policies everywhere, `getUser()` route guards, `getClaims()` server middleware, CSRF middleware. Deductions: account-enumeration probes, 6-char passwords, localStorage sessions (all addressed client-side this run except session storage) |
| PR.AT Awareness & Training | 1 | 2 | 1 | N/A-ish solo project; no contributor security guidance in README |
| PR.DS Data Security | 2 | 3 | 1 | Signed URLs (1 h) for attachments, private bucket intended; but no bucket limits in migrations pre-fix, no security headers, `.env` committed |
| PR.PS Platform Security | 2 | 3 | 1 | Dependencies patched to 0 vulns this run; no CI/pinning policy pre-fix; dual lockfiles |
| PR.IR Infrastructure Resilience | 1 | 2 | 1 | Soft-delete/trash for tasks exists in-app; infra backup/PITR depends on Supabase plan — unevidenced in repo |

### DETECT (DE) — Current avg 1.0 → Target 2.0

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| DE.CM Continuous Monitoring | 1 | 2 | 1 | No logging/monitoring beyond `console.error` capture (`src/lib/error-capture.ts`); error pages are generic/safe |
| DE.AE Adverse Event Analysis | 1 | 2 | 1 | No alerting or log review process; Supabase logs not referenced anywhere in repo |

### RESPOND (RS) — Current avg 1.0 → Target 2.0

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| RS.MA Incident Management | 1 | 2 | 1 | No incident plan/runbook in repo |
| RS.AN Incident Analysis | 1 | 2 | 1 | No procedure; the probe-account cleanup in the security review is the first live example |
| RS.CO Response Communication | 1 | 2 | 1 | No templates/contacts defined |
| RS.MI Incident Mitigation | 1 | 2 | 1 | Mitigations were ad-hoc commits historically (e.g. "update @tanstack/react-start to patched version") |

### RECOVER (RC) — Current avg 1.0 → Target 2.0

| Category | Current | Target | Gap | Evidence |
|----------|:---:|:---:|:---:|----------|
| RC.RP Recovery Plan Execution | 1 | 2 | 1 | Migrations in repo are reproducible, but no restore test/plan; data recovery depends on Supabase PITR (plan-dependent) |

## Overall Summary

| Function | Current Avg | Target Avg | Gap |
|----------|:---:|:---:|:---:|
| Govern | 1.0 | 2.2 | 1.2 |
| Identify | 1.3 | 2.3 | 1.0 |
| Protect | 1.6 | 2.8 | 1.2 |
| Detect | 1.0 | 2.0 | 1.0 |
| Respond | 1.0 | 2.0 | 1.0 |
| Recover | 1.0 | 2.0 | 1.0 |
| **Overall** | **1.2** | **2.2** | **1.0** |

Interpretation: engineering controls (Protect) are ahead of governance/detection —
typical for a solo-built product with a managed backend (Supabase supplies much of
PR.AA/PR.DS/PR.IR capability, but it is undocumented/unverified in-repo).
Realistic target for a project this size is Tier 2 (Risk-Informed) across the board
with Tier 3 in PR.AA/PR.DS/PR.PS — not Tier 4.

## Top Priority Gaps & Roadmap

| # | Category | Current → Target | Recommended Action | Status |
|---|----------|:---:|---|---|
| 1 | PR.AA | 2 → 3 | Rotate/remove probe-created accounts; raise Supabase password minimum to 12; evaluate cookie-based sessions | Client fixes done 2026-12-11; dashboard actions pending (owner) |
| 2 | PR.DS | 2 → 3 | `supabase db push` the cross-tenant RLS + bucket limits migration; purge `.env` from git history or rotate publishable key | Migration written; push pending (owner) |
| 3 | PR.PS | 2 → 3 | Keep CI gate (lint/typecheck/test/audit/build), single lockfile | Done 2026-12-11 |
| 4 | GV.PO / ID.IM | 1 → 3/2 | Adopt `docs/security-review-*.md` + this scorecard as living docs; re-score quarterly | Started 2026-12-11 |
| 5 | DE.CM / DE.AE | 1 → 2 | Enable/review Supabase Auth + Postgres logs; add a weekly Dependabot/audit review habit; consider an error-reporting service | Next (0–3 mo) |
| 6 | RS.MA / RC.RP | 1 → 2 | Write a 1-page incident + restore runbook (key rotation, user purge, `supabase db push`/restore steps); test a restore | Next (0–3 mo) |
| 7 | PR.DS (CSP) | 2 → 3 | Move CSP from `'unsafe-inline'` to nonce-based once TanStack SSR inline assets are inventoried | 3–12 mo |

Roadmap by horizon (per skill Phase 4):
- **0–3 months (quick wins):** items 1–6 above — dashboard password policy, migration push,
  probe-account cleanup, `.env` history decision, 1-page runbook, Dependabot enablement.
- **3–12 months:** cookie-based sessions evaluation, nonce CSP, log review routine,
  restore drill against a Supabase branch/project.
- **12–24 months:** formalize Tier-3 evidence (metrics from CI, scheduled reassessment
  replacing this scorecard), tabletop incident exercise.

## Sign-off

| Role | Name | Signature | Date |
|------|------|-----------|------|
| Owner/CISO (solo maintainer) | abhijeetbafna | _pending_ | |
| Assessor | AI-assisted, repo-evidence only | 2026-12-11 in working tree | |

Caveats: scores reflect repository evidence only. Supabase-side settings (Auth password
policy, email confirmation, PITR, log retention) were not inspected and could raise or
lower PR/DE/RC scores once verified with the project owner.
