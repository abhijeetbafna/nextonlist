# Legal & Compliance Register — NextOnList

Last reviewed: 2026-12-11 (against the `global-legal-compliance` skill).
Public-facing texts: [/privacy](../../src/routes/privacy.tsx) · [/terms](../../src/routes/terms.tsx) ·
[/security](../../src/routes/security.tsx) · [/accessibility](../../src/routes/accessibility.tsx) ·
[/licenses](../../src/routes/licenses.tsx) — linked from the site footer and signup screen.
This register is an engineering summary, not legal advice; engage qualified counsel before
operating commercially at scale.

## Applicability matrix (auto-detected from the codebase)

| Area | Status | Basis |
|---|---|---|
| Privacy policies (GDPR/CCPA/LGPD/DPDPA/PIPEDA…) | **Applies — implemented** | `/privacy` page + footer/signup links; local-first disclosures (hosting logs, relays, STUN) |
| Cookies / GPC | **Applies — implemented** | No tracking cookies/analytics/ads; one functional sidebar-state cookie disclosed; no sale/share so GPC opt-out is structurally honored |
| Terms of Service + signup acceptance | **Applies — implemented** | `/terms` page; unchecked checkbox gates account creation |
| UGC / DMCA / DSA | **Partially N/A** | Content is end-to-end encrypted and device-held; we cannot review/remove relay content. Reporting path documented in Terms §6/§11; relay operators are the enforcement point |
| Consumer billing, tax/VAT, sanctions | **N/A** | Free open-source app; no payments, subscriptions, or payouts detected (no payment SDKs) |
| Marketing email/SMS | **N/A** | No email sending exists (no account server); no newsletters |
| AI features / EU AI Act | **N/A** | No AI features, chatbots, or automated decision-making detected |
| Children (COPPA/GDPR age) | **Applies — disclosed** | Not directed at children; 13+/16+ eligibility in Terms §2 and Privacy §10; no age data collected |
| Accessibility (WCAG 2.1 AA / EAA) | **Applies — implemented with known gaps** | `/accessibility` statement; semantic HTML, keyboard paths, list-view alternatives to drag-and-drop; chart internals + some dialog focus edge cases listed as gaps |
| Open-source licensing | **Applies — implemented** | MIT `LICENSE` added; direct-dependency scan: MIT/Apache-2.0/ISC/Unlicense only, no copyleft in shipped app (dev-only Apache: typescript/playwright) |
| Vendors & transfers | **Applies — documented below** | Hosting processor; user-configured public relays (encrypted); STUN only during pairing |
| Security reporting | **Applies — implemented** | Root `SECURITY.md` + GitHub private advisories; `/security` page |

## Record of Processing Activities (summary)

| Data | Where it lives | Who can access | Retention | Transfer |
|---|---|---|---|---|
| Identity vault (wrapped seed/data key, email label) | Browser IndexedDB only | This device, after password unlock | Until deleted by user or browser data cleared | Never published |
| Tasks/profile/habits/attachments (plaintext at rest in own browser; encrypted in transit) | IndexedDB; encrypted blobs/events on relays if sync on | User's devices (data key) | Local until deleted; relay ciphertext until relay prunes | Relays worldwide (ciphertext + metadata) |
| Recovery phrase | Shown once at signup; never stored/transmitted by the app | User | User's responsibility | Never |
| Hosting server logs (IP, UA, URLs) | Static host (e.g. Vercel) | Host as processor | Host's standard log retention | Host's global network |
| STUN metadata (pairing only) | Google public STUN | Google | Per Google policy | US/global |
| UI prefs (theme, sidebar, time format) | localStorage (+ functional sidebar cookie) | This browser | Until cleared | Never |

## Vendors / processors

| Vendor | Role | Personal data | Notes |
|---|---|---|---|
| Static host (Vercel or DIY static hosting) | Serves the app | IP + request logs | Processor under host's standard DPA/terms; self-hosting possible (static build) |
| Public Nostr relays (user-configurable, defaults damus/nos.lol/nostr.band) | Encrypted sync storage | Ciphertext + pubkey/timing/IP | Not our processors — independent, user-selected; no DPA possible; payloads unreadable by design |
| Google Public DNS/STUN | Pairing NAT discovery | IP address | Pairing-only; avoidable by not pairing |
| DiceBear API (api.dicebear.com) | Generated avatar previews in Settings → Profile | IP, user-agent, avatar style/seed | Only fetched when the avatar picker renders; disclosed in Privacy §3; custom upload avoids it |
| Google Drive / Microsoft OneDrive / Dropbox (user-connected) | Optional encrypted cloud backup (Settings → Cloud backup) | Ciphertext backups + metadata (timestamps, sizes, generations); account email via profile API at connect | Only when the user connects their own account with their own OAuth client ID; minimum scopes; tokens encrypted at rest; disclosed in Privacy §3 |
| npm / GitHub | Source distribution | Account data on those platforms ( maintainers, not app users) | Users of the app need no GitHub/npm account |

## Self-service rights implementation

- Access/portability: Settings → Export encrypted backup (full JSON of document + attachments, encrypted with the account data key).
- Correction: in-app editing everywhere.
- Deletion/erasure: Settings → Delete local account & data (wipes IndexedDB incl. vault) + trash/permanent task deletion.
- Opt-out of sharing: structurally complete — no sale/share/analytics; sync off = nothing published.
- GPC: honored by design (nothing to opt out of); stated in Privacy §1/§5.

## Pre-launch checklist status (skill §Pre-Launch)

- [x] Privacy Policy published + footer/signup links
- [x] Terms published + unchecked acceptance checkbox at signup
- [x] No non-essential trackers (nothing to consent-gate); GPC posture stated
- [x] Age statement (no collection of age data)
- [x] Self-service export/correction/deletion workflows
- [x] License scan of direct dependencies (no copyleft in shipped app); LICENSE file present
- [x] SECURITY.md + private reporting path
- [~] WCAG 2.1 AA: implemented with documented gaps (see Accessibility page) — full audit with axe/Lighthouse + screen reader still pending
- [ ] ROPA formal sign-off by a named controller (open-source project — maintainer ownership to be recorded when a legal entity exists)
- [ ] Counsel review of Privacy/Terms before commercial launch
- N/A: billing/tax/sanctions, marketing consent, AI disclosure, DMCA agent registration (no hosted UGC; see Terms §6)

## Claim-vs-code verification (2026-12-11 engineering pass)

Every public claim was re-checked against the shipped code (this is **not**
counsel review — see open items below):

| Claim | Verified against | Result |
|---|---|---|
| No analytics/ads/trackers loaded | grep for gtag/posthog/plausible/matomo/sentry/hotjar in `src/` | ✅ none |
| One functional sidebar cookie only | `src/components/ui/sidebar.tsx:86` (`document.cookie`) | ✅ only writer |
| Local-only = nothing published | `sync.ts getRelays/syncNow` | ⚠️ was false (empty list fell back to defaults) → **fixed**: saved empty list honored, status `local-only` |
| STUN default Google, pairing-only | `src/lib/sync/webrtc.ts:25` | ✅ |
| DiceBear avatar previews | `settings.tsx` avatar generators | ⚠️ was undisclosed → **fixed**: Privacy §3 bullet + vendor row above |
| Deletion erases local vault/doc/blobs; relay copies remain until pruned; other devices unaffected | `settings.tsx` delete flow + `local-db deleteDatabaseAll` | ✅ (copy corrected to Preferences path + other-device sentence) |
| Children: no age data collected, 13+/16+ eligibility | grep birth/age fields | ✅ none collected |
| Security headers (HSTS/nosniff/CSP) | `vercel.json` | ✅ present; CSP allows `img-src https:` (DiceBear) — noted |
| Revocation copy: stops future sync + rotates keys; copied data unaffected | `sync/keys.ts`, `key-rotation.test.ts` | ✅ implemented this round |

Open (require humans, not code): counsel review for launch jurisdictions;
named controller/ROPA sign-off; WCAG audit completion (axe run — see
Accessibility page gaps); owner rotation/retirement of the historical
Supabase publishable key (`docs/SECRET_HISTORY_AUDIT.md`).

## Known residual risks

1. Hosting-provider and relay metadata (IP, timing, pubkeys) are outside our control.
2. Relay ciphertext persists beyond local deletion until relays prune it (unreadable without keys, but not erasable by us).
3. Jurisdiction/governing-law clauses use neutral drafting pending a named legal entity + counsel review.
