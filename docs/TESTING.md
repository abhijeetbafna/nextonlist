# Testing

Run: `npm test` (Vitest, node environment — no browser needed). CI runs
lint → typecheck → tests → `npm audit --audit-level=high` → build on every push/PR.

## Covered today (54 tests, 11 files)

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

Notes: IndexedDB paths are exercised through the in-memory fallback (same async
API); PBKDF2 uses WebCrypto in Node 22+ CI. The Automerge save/load merge
round-trip in `doc.ts` exists because of a real wasm aliasing panic found by
these tests — keep the test that covers merging with an ancestor.

## Not yet covered (spec §10 scenarios, planned)

- E2E Scenarios 1–10 (registration persistence across refresh, offline use,
  phrase restore on device B, offline-merge convergence, QR pairing, relay
  outage, all-relays-down usability, revocation, storage-clear recovery):
  need a browser harness (Playwright) + fake relays; the unit layers above are
  the seams they will drive. Manual equivalents: run `npm run dev`, register,
  refresh (data persists), lock/unlock, restore in a second browser profile.
- Live two-browser pairing + WebRTC session and real-relay publish/fetch
  (network-dependent; verify manually with Settings → "Sync now" and the
  pairing screens — unit-tested logic, not yet exercised against real relays
  or two physical devices).
- IndexedDB actual-browser durability (restart/eviction/private mode): unit
  tests run the in-memory fallback; Settings now warns when durability is
  unavailable, but real eviction behaviour is browser-specific.
- Performance: large-doc snapshot size/merge time; IndexedDB quota behaviour
  with many attachment blobs.
