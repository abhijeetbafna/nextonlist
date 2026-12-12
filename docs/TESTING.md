# Testing

Run: `npm test` (Vitest, node environment — no browser needed). CI runs
lint → typecheck → tests → `npm audit --audit-level=high` → build on every push/PR.

## Covered today (71 tests, 14 files)

| File | Covers |
|---|---|
| `src/lib/identity/identity.test.ts` | BIP39 vector (entropy→phrase→seed→pubkey), HKDF domain separation, Schnorr sign/verify, invalid-phrase rejection, phrase normalization, vault create/lock/unlock, wrong-password & email-mismatch, restore-on-fresh-device yields identical pubkey, data-key encrypt/decrypt round-trip, locked-state refusal |
| `src/lib/sync/doc.test.ts` | Automerge save/load round-trip, concurrent offline edits merge without loss (spec scenario), idempotent re-merge, CRDT delete propagation |
| `src/lib/sync/sync.test.ts` | Nostr event build + signature/pubkey/docId verification, pairing invite round-trip/expiry/garbage/single-use replay rejection, ECDH seed wrap/unwrap round-trip, incremental change apply convergence |
| `src/lib/identity/identity-hardening.test.ts` | changePassword preserves identity, tampered KDF iterations rejected (no hang), flipped ciphertext rejected, malformed vault → CORRUPT_VAULT, per-encryption nonce uniqueness, paired (data-key-only) device decrypts without holding a root key |
| `src/lib/sync/device.test.ts` | root-signed device certs, uncertified device rejected, revocation honored, forged cert rejected, legacy root events still accepted, chained enrollment trust, post-revocation issuance + revoked re-enrollment rejected, event-time revocation cutoff |
| `src/lib/sync/store.test.ts` | corrupt snapshot quarantine + fresh start, cross-tab merge-on-persist convergence, foreign-account doc reset on reseed |
| `src/lib/sync/attachments.test.ts` | chunk split/join, SHA-256 vector, verified assembly, missing-chunk and integrity-mismatch rejection |
| `src/lib/backup.test.ts` | encrypted backup export/import merge, cross-account backup rejected |
| `src/lib/migrate-supabase.test.ts` | legacy import normalization, idempotent re-import, invalid-shape rejection |
| `src/lib/task-utils.test.ts` | sort/filter/tree/quick-add (incl. null-date and orphan regressions) |
| `src/lib/attachment-validation.test.ts` | upload allowlist/size/filename sanitization |
| `src/lib/sync/keys.test.ts` | key-epoch announcement/wrap round-trip, only-target-device unwrap, non-root announcements ignored (no epoch inflation), malformed wrap targets rejected |
| `src/lib/identity/key-rotation.test.ts` | **revoked-device simulation**: epoch-0-only holder reads history but cannot decrypt epoch-1 payloads; legitimate key distribution restores access; learned keys persist across lock/unlock (encrypted epoch store); root phrase-restore derives all epochs; legacy v1 payloads still decrypt |
| `src/lib/cloud/engine.test.ts` | cloud backup engine against an in-memory fake provider: ciphertext-only uploads (no plaintext titles), preview + conflict detection, merge vs explicit replace, cross-account replace/decode refusal, SHA-256 tamper rejection, keep-10 pruning, attachments-off flag, single-flight concurrent triggers, expired-token reconnect state; PKCE challenge vector + implicit-fragment parsing |

Notes: IndexedDB paths are exercised through the in-memory fallback (same async
API); PBKDF2 uses WebCrypto in Node 22+ CI. The Automerge save/load merge
round-trip in `doc.ts` exists because of a real wasm aliasing panic found by
these tests — keep the test that covers merging with an ancestor.

## Browser E2E (Playwright, real relays)

`scripts/browser-e2e.mjs` drives two isolated Chromium profiles against the
production preview (`npx vite preview --port 6200`, then `node
scripts/browser-e2e.mjs`): registration + phrase, task create/edit, phrase
restore on a clean profile, relay convergence, offline concurrent edits +
reconnect merge, attachment transfer, encrypted-backup restore on a fresh
profile, QR pairing (pasted invite) + approval, revocation with key rotation
(revoked device must not read post-revocation data), delete-local-data +
phrase recovery, and a mobile-viewport smoke. It is slow (public relays) and
reports honest PASS/FAIL per step — see the last run summary in the release
notes/PR before treating any step as production-verified.
`scripts/axe-audit.mjs` runs axe-core (WCAG 2A/AA) over public + authenticated
pages plus dialog keyboard checks. `scripts/relay-probe.mjs` /
`scripts/probe2.mjs` are connectivity/sync diagnostics.

## Not yet covered (spec §10 scenarios, planned)

- Live cloud-provider OAuth (Google/OneDrive/Dropbox): adapters are covered
  by fake-provider engine tests; a real-account smoke test needs the user's
  own OAuth client IDs (setup in Settings → Cloud backup). MEGA/iCloud are
  documented infeasible in `docs/CLOUD_BACKUP.md`.
- Two *physical* devices (camera QR scan, real-network WebRTC/NAT, mobile OS
  browser storage eviction): the Playwright run simulates profiles on one
  machine over public relays.
- Relay outage / all-relays-down and storage-clear recovery scenarios in the
  browser harness.
- IndexedDB actual-browser durability (restart/eviction/private mode): unit
  tests run the in-memory fallback; Settings now warns when durability is
  unavailable, but real eviction behaviour is browser-specific.
- Performance: large-doc snapshot size/merge time; IndexedDB quota behaviour
  with many attachment blobs.
