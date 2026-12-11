# Implementation Audit — 2026-12-11 (independent, code-verified)

Method: source read of identity/sync/store/local-db/api/auth/settings + package/build
config, existing tests executed. Statuses use the prompt's classification. Line refs are
to HEAD of this working tree before Phase B fixes.

## Feature classification

| Feature | Class | Evidence |
|---|---|---|
| Landing/dashboard/all Todo UI | Fully implemented & verified | routes/components; build + preview smoke pass |
| BIP39 identity derivation | Fully implemented & verified | `identity.ts` seedFromPhrase/signingPrivFromSeed; standard test vectors pass |
| Password vault (PBKDF2-600k + AES-GCM) | Implemented but requires hardening | H-1: stored `iterations` trusted unbounded; corrupt b64 throws raw |
| Unlock / restore / change password | Implemented but requires hardening | changePassword untested (M-3); restore overwrites vault by design |
| Automerge doc (merge semantics) | Fully implemented & verified | `doc.ts` mergeDocs; concurrent-edit test passes |
| Snapshot sync over Nostr | **Incorrect under race (C-1)** | merge logic correct, replaceable-event transport unsafe (§4.1 scenario below) |
| Incremental sync | Not implemented | helpers `encodeChangesSince` existed unused; snapshot-only publishing |
| Device credentials / revocation | Missing | every device holds root seed; all events signed by root (`sync.ts` `getSigningSecret`) |
| QR pairing / WebRTC | Partially implemented | invite codec + ECDH wrap + button exist; no QR render/scan, no RTC, invites replayable within TTL (M-1) |
| Attachment sync | Partially implemented (metadata only) | blobs local-only; other devices show meta whose bytes don't exist (H-5) |
| IndexedDB persistence | Implemented but requires hardening | corrupt snapshot bricks app (C-2); cross-tab overwrite (C-3); silent memory fallback (H-6) |
| Account-switch safety on one device | **Incorrect (M-6/H-2)** | `ensureSeeded` early-returns if any profile exists → foreign doc/docId retained after restoring a different account |
| Backup/export | Missing | H-7 |
| Legacy Supabase data import | Missing | H-8 (data preserved in Supabase, no in-app path in) |
| Sync status accuracy | Implemented but requires hardening | H-3 partial-success reported as "synchronized"; H-2 lost reruns |
| Relay privacy (no plaintext) | Fully implemented & verified | payloads AES-GCM+base64 only; event tags carry docId/pubkey only |

## Findings

### C-1 CRITICAL — Snapshot replaceable-event race can lose a published version
- **Where:** `sync/nostr.ts` `buildSyncEvent` (kind 30078, `d=docId`), `sync/sync.ts` push.
- **Observed:** all devices share one signer (root pubkey) and one `d` value, so relays
  keep exactly **one** snapshot per account. Scenario (prompt §4.1): A,B at v10, both
  edit offline, both reconnect. If B fetches before A publishes, then publishes v11B,
  the relay replaces v11A. A still holds v11A locally and re-merges on its next sync,
  so loss requires A to lose local storage (browser clear/crash profile) before that
  re-sync — a real, narrow data-loss window. created_at second-ties make "newest" arbitrary.
- **Fix (Phase E, in progress):** unique-`d` incremental change events (`<docId>:inc:<head>`)
  that no device can overwrite, plus snapshot compaction; pull merges snapshot then
  applies increments with retry-until-progress ordering. Backward-compatible: legacy
  snapshot events remain valid pull sources (verifySyncEvent path retained).

### C-2 CRITICAL — Corrupt persisted snapshot bricks the app
- **Where:** `sync/store.ts` `loadDoc()` — `decodeDoc(b64ToBytes(stored))` uncaught.
- **Observed:** any corrupt/truncated IDB value (interrupted write, quota, tampering)
  makes every hook throw forever; no recovery path, data stranded.
- **Fix:** quarantine corrupt bytes to `automerge-doc-corrupt-<ts>`, start fresh doc;
  surfacing via console + kv for manual recovery. Backward-compatible.

### C-3 CRITICAL — Concurrent tabs overwrite each other
- **Where:** `store.ts` `persist()` writes whole snapshot; tabs never merge.
- **Observed:** Tab1 and Tab2 load v10, edit differently, persist — last writer wins,
  other tab's change silently gone from storage (its memory diverges).
- **Fix:** merge-before-persist (re-read stored snapshot, CRDT-merge) serialized with
  `navigator.locks` when available. Backward-compatible.

### H-1 HIGH — Vault record tampering: unbounded KDF iterations (DoS) + raw throws
- **Where:** `identity.ts` `unwrapPayload` trusts `vault.iterations`; `b64ToBytes` throws on corrupt data outside try.
- **Repro:** set `iterations` to 10^9 in IDB → unlock hangs. Corrupt salt b64 → uncaught DOMException.
- **Fix:** validate v1 record (iterations 100k–2M, salt 16B, nonce 12B, ct non-empty) →
  `IdentityError("CORRUPT_VAULT")`. Backward-compatible (600k within bounds).

### H-2/H-3 HIGH — Sync lifecycle inaccuracies
- `syncNow` drops `scheduleSync` calls that arrive while `running` (no rerun queue) → changes can sit unpublished until next mutation/unlock.
- `state:"synchronized"` when only some relays ack; fetch timeout returns `[]` indistinguishable from "no remote data".
- Fix: rerun flag; `published-partial` state; fetch result carries `ok` flag into status error text.

### H-4 HIGH — Root key on every device; revocation impossible
- `identity.ts` session holds root signing secret; all sync events root-signed. A revoked/lost device retains full account capability forever.
- Fix (Phase C): per-device keys inside vault v2, root-signed device certificates +
  revocation events, device-signed sync events verified against cert chain; legacy root-signed events still accepted.

### H-5 HIGH — Attachment metadata syncs, bytes don't
- Other devices render attachment rows; `attachmentUrl()` returns null. Users see phantom files.
- Fix (Phase E): chunked (32 KiB) data-key-encrypted blob events, SHA-256 integrity in
  metadata, resume via per-chunk publish tracking, missing-blob fetch on sync.

### H-6 HIGH — Silent in-memory fallback masquerades as persistence
- `local-db.ts` resolves `null` on IDB blocked/error and writes to memory Maps with identical API.
- Fix: `isDurableStorage()` flag + Settings warning when fallback is active.

### H-7 HIGH — No backup/export
Browser-storage loss + relay snapshot race (C-1) = unrecoverable. Fix: encrypted backup file export/import (merge-on-import).

### H-8 HIGH — No legacy-data import path
Supabase data still exists in the legacy project (untouched), but the new app offers no way in. Fix: validated JSON importer merging by id (no overwrite) + export SQL in MIGRATION.md.

### M-1 MEDIUM — Pairing incomplete + invites replayable
Invite button only; no QR render/scan; no consumption tracking (10-min replay window); no WebRTC. Fix (Phase D).

### M-2 MEDIUM — Account switch mixes documents
`ensureSeeded` returns early if *any* profile exists. Restoring account B on a device holding account A's doc keeps A's doc + docId. Fix: profile-id mismatch → quarantine + fresh doc. (Severity raised: mixes two people's data locally.)

### M-3 MEDIUM — Untested: changePassword, nonce uniqueness, corrupt vault
Fix: add tests (§13 list).

### M-4 MEDIUM — Attachments lack integrity hash
Fix: `sha256` in metadata (H-5 work).

### M-5 MEDIUM — `local-db` transaction resolves on request, not tx completion
Single-op txs make this mostly harmless; note + keep. (Lowered to Low after inspection.)

### L-1 LOW — `npubFromPubkeyHex` silently NaNs on bad hex; base64 helpers triplicated; attachment object URLs never revoked.

## Verified sound (no change)

- BIP39/HKDF derivation + domain separation (test vectors pass); signing ≠ data key.
- AES-GCM nonces: fresh `crypto.getRandomValues(12B)` per encryption (vault + data key).
- Merge-not-replace pull path; signature/pubkey/kind/d-tag verification on every event.
- No plaintext secrets in relay events, logs (`console.error` call sites carry no key material), URLs, or localStorage (vault/doc live in IDB; localStorage holds only UI prefs).
- `npm audit` = 0; CSP/other headers in `vercel.json`; no `dangerouslySetInnerHTML` user sinks.
- PBKDF2-600k-SHA256 performance: ~0.3–1 s unlock on typical hardware (acceptable; Argon2id upgrade path preserved via vault `kdf`/`iterations` fields).

## Round 2 addendum — root custody & status semantics (2026-12-11, P0)

Re-audit of the Round-1 implementation against the hardening prompt found:

- **P0-1 (Critical, fixed): pairing transferred the root seed.** `settings.tsx`
  `approveOffer` wrapped `getSeedBytes()` to the new device, which
  `restoreFromSeedBytes` installed as full root. Any paired device could mint
  root-signed certs and silently re-enroll after revocation with a fresh key.
  **Fix:** pairing now transfers only the account **data key** (ECDH-wrapped);
  paired vaults store `dataKeyB64` with empty seed, `getSigningSecret()` returns
  null, root cert issuance is impossible on paired devices. Enrollment is
  **device-chained** (`device-enroll:` certs signed by the approving device's
  key, trust-walked to a root cert in `parseDeviceRegistry`); enrollments issued
  after the issuer's revocation time are rejected, and events signed after a
  device's revocation time are rejected. Tests: chain trust, revoked
  re-enrollment, paired-custody decrypt capability. **Residual (documented):**
  phrase-restored devices inherently hold the root seed and can mint root certs
  indistinguishably from legitimate new devices; revocation against root
  holders is advisory until account rotation.
- **P0-2 (High, fixed): status overclaiming.** "Synchronized" was shown on any
  ack; UI now distinguishes published-to-all / published-to-some / offline /
  pending, shows "relays last checked" separately, and states plainly that no
  status proves another device retrieved/merged data (no read receipts exist).
- Backward compatibility: legacy root-signed events and root certs still
  accepted; legacy seed-wrap pairing messages still handled on the new device;
  vault v1 records migrate on unlock; data-key vaults are a superset payload.

## Phase B–F plan (this audit's corrections)

B: C-2, C-3, H-1, H-2, H-3, M-2, H-6 → C: H-4 device certs → E: C-1 incremental, H-5 attachments, H-7 backup, H-8 import → D: M-1 QR/WebRTC pairing → F: full verify + doc updates.
