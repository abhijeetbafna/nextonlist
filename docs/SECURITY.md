# Security — threat model & cryptographic design

## Identity scheme (implemented in `src/lib/identity/identity.ts`)

```
256-bit entropy (crypto.getRandomValues)
  → BIP39 mnemonic, 24 words (recovery phrase)          [@scure/bip39]
  → BIP39 seed = PBKDF2-HMAC-SHA512(mnemonic, "", 2048)  [standard BIP39]
  → HKDF-SHA256(seed, salt="nextonlist-identity-v1", info=…)
      ├─ info "nextonlist/signing/v1"  → secp256k1 secret → Schnorr pubkey =
      │                                  account ID (hex / npub). Nostr signing.
      └─ info "nextonlist/data-key/v1" → AES-256-GCM data key (sync payloads)
password → PBKDF2-HMAC-SHA256 ×600,000 (WebCrypto, 16-byte random salt)
  → AES-256-GCM wraps JSON {seed, email, pubkeyHex} → IndexedDB `vault` record
```

Decisions and rationale:

- **No NIP-06 path.** NIP-06's optional mnemonic derivation carries cautionary
  guidance; we treat the BIP39 phrase as the backup representation of the entropy
  and derive keys with explicit HKDF domain separation instead. Restoring the
  phrase reproduces the seed, hence every key, on any device. Changing BIP39/
  NIP-06 guidance later cannot silently change our identities.
- **Argon2id deferred, PBKDF2 now.** PBKDF2-HMAC-SHA256 at OWASP's 600k iterations
  via WebCrypto is native in all browsers (no WASM, no `unsafe-eval` CSP pressure)
  and memory-hardness is traded for ubiquity. The vault record stores `kdf` +
  `iterations`, so an Argon2id upgrade (`@argon2/browser` or WASM) is a
  re-wrap-only migration. Flagged as the top crypto follow-up.
- **Email is a label**, stored only inside the encrypted vault payload, checked
  case-insensitively on unlock, never published, never a lookup key elsewhere.
  Account discovery across devices is by phrase or pairing only (spec §12.1) —
  this is handled honestly in UI copy ("email alone can't locate it").
- **Key separation:** signing ≠ data key (different HKDF info labels, test-asserted).
  Pairing seed-wrapping uses ECDH+HKDF with its own label (`sync/pairing.ts`).

### Test vectors (asserted in `identity.test.ts`)

| Input | Expected |
|---|---|
| entropy `00×16` | phrase `abandon ×11 … about` |
| that phrase | seed `5eb00bbd…e38e4` (standard BIP39 empty-passphrase vector) |
| seed → signing HKDF | pubkey `28cf1a77…f8935` |

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Malicious relay operator | Payloads AES-256-GCM encrypted with data key; events signed; pubkey/docId/tags verified before merge; undecryptable events skipped | Relay sees timing, sizes, account pubkey, doc id, IP. Ciphertext compaction/size leaks activity volume. |
| Malicious/compromised other device | Per-device signing keys + root-signed certs or device-chained enrollments; paired devices hold **no root seed** (data key only). Revoked devices' post-revocation events and enrollments are rejected by others once they see the revocation | A compromised *unlocked* device can still read everything it has synced. A device holding the root seed (phrase-created/restored) can mint certs indistinguishably from a legitimate new device — revocation against root holders is advisory only (see hierarchy below). |
| Browser XSS | No `dangerouslySetInnerHTML` user sinks (chart CSS is developer config); CSP + nosniff/HSTS headers (`vercel.json`); React escaping | XSS in the app origin can read unlocked memory + IndexedDB. CSP still allows `'unsafe-inline'` for SSR assets — nonce tightening pending (see nist doc PR.DS). |
| Malicious extensions / compromised browser | — | **Cannot be protected.** An unlocked tab's memory is readable by design. Lock on shared machines. |
| Stolen recovery phrase | Phrase shown once at signup, never stored/transmitted; 256-bit entropy + BIP39 checksum | Bearer secret: whoever holds it *is* the account. Offline storage is the user's responsibility (UI says so). |
| Weak password | ≥12 chars enforced for new passwords; PBKDF2-600k wrapping means offline guessing must break AES or brute-force the KDF against a stolen vault | Vault theft + weak password = offline crackable, password-strength-bound. Phrase remains stronger. |
| Replay attacks | Nostr event ids are signatures over content+timestamp; merge is idempotent (CRDT); pairing invites expire in 10 min with random nonce, single-use by design | Relay can withhold/reorder (censorship) but cannot forge. Old snapshots re-delivered merge harmlessly. |
| Relay censorship / data loss | Multiple relays by default; local doc is primary; publish ack required before "Synchronized" | Relays are not storage guarantees (spec §12.2): a brand-new device restored by phrase depends on at least one relay still holding a snapshot. Export/backup guidance: keep an unlocked device. |
| Device revocation | Root-signed revocation events; acceptance checks revocation time against event/enrollment `created_at`; Settings revocation requires a root-holding device | Paired (non-root) devices are fully excluded after revocation propagates. Root-seed holders remain able to re-enroll (cryptographically equivalent to the phrase) — against them, revocation is advisory until the account is rotated to a new phrase. Nothing un-copies data already downloaded. |
| Network interception | wss:// relays; TLS | Metadata only. |

## Storage of secrets

- Plaintext seed (root devices) / data key (paired devices) exists **only in tab
  memory** while unlocked (`lock()` drops it). Paired vaults contain no seed at all.
- IndexedDB holds: AES-GCM-wrapped vault, Automerge snapshot (application data is
  *not* separately encrypted at rest on the user's own device — see limitations),
  attachment blobs, sync metadata. Nothing secret is ever written to localStorage
  (only pre-existing UI prefs remain there), logs, or URLs.
- Service-worker/offline asset caching is not yet shipped; when added, caches must
  never contain vault/doc bytes.

## Device hierarchy (Phase C, implemented)

```
root identity (phrase) ── signs ──▶ device certificate ──▶ device signing key
        │                                (per device, in vault v2)
        └── derives data key (unchanged, account-wide)
```

Each device generates its own device keypair at create/restore/unlock-migration.
Two authorization paths, both verified in `sync/device.ts`:

- **Root-signed certificate** (`device-auth:<pubkey>`) — issued on the root-holding
  device (account creation / phrase restore). Legacy assumption: phrase = root.
- **Chained enrollment** (`device-enroll:<pubkey>`) — an already-trusted device
  enrolls a new device by signing with *its own device key*. Pairing transfers
  only the account **data key** (ECDH-wrapped), never the root seed, so paired
  devices can enroll further devices by chain but cannot mint root certs.

Sync events are signed by device keys and accepted only if the signer is
chain-trusted to the root and was not revoked at the event's `created_at`.
Enrollments issued by a device *after* its revocation time are rejected —
so a revoked paired device cannot silently re-enroll itself (or fresh keys)
to continue syncing, once others have seen the revocation. Legacy root-signed
events remain accepted for backward compatibility.

**Encryption-key rotation on revocation (implemented, `sync/keys.ts`).**
Certificate revocation alone is not sufficient: the revoked device keeps the
shared data key, so if future data stayed encrypted under it, the revoked
device could still fetch ciphertext from relays and decrypt it. Every
revocation therefore rotates the data-key epoch: epoch 0 is the legacy
seed-derived key (`nextonlist/data-key/v1` payloads remain decryptable as
history), epoch *n* ≥ 1 is `HKDF(seed, "nextonlist/data-key/epoch-n")` for
root devices and is distributed to each remaining authorized device wrapped
(NIP-44) to that device's pubkey (`key-wrap:<n>:<pubkey>` events, announced by
root-signed `key-epoch:<n>`). Payloads carry their epoch (`v2.<epoch>.…`).
After rotation a revoked paired device cannot decrypt newly encrypted data
(verified by `key-rotation.test.ts`: epoch-0-only holder reads history but
fails on epoch-1 payloads; wraps unwrap only for their target device).
Devices that have not yet received the new key pause publishing rather than
encrypt under the old key. Learned keys persist in an IDB store encrypted
under a device-key-derived key. Residual: a revoked device that holds the
root seed can derive every epoch — against root holders only account
rotation (new phrase) helps.

Residual honesty: a stolen *unlocked* device is still fully compromised for
data it can read. A device holding the root seed (phrase-created/restored)
can mint root-signed certs indistinguishable from a legitimate new device —
against root holders, revocation is advisory until account rotation (new
phrase). Revocation also cannot erase copied data, and an offline device
learns of revocation only on reconnect. Vault records are validated before
use (KDF bounds, field lengths → `CORRUPT_VAULT`), so IDB tampering yields a
clean error, not a hang or silent corruption.

## Optional cloud backup (implemented, separate from Nostr sync)

Settings → Cloud backup can connect Google Drive / OneDrive / Dropbox with
bring-your-own OAuth client IDs (PKCE; minimum scopes: `drive.file`,
`Files.ReadWrite.AppFolder`, Dropbox `files.*` in a dedicated folder).
Payloads are the standard encrypted v2 backups — providers see ciphertext
plus a metadata-only manifest (timestamps, sizes, generation, SHA-256).
OAuth tokens are stored in IndexedDB encrypted with the account data key.
Restore verifies SHA-256 before decryption, previews contents, defaults to
CRDT merge, and requires explicit confirmation for replace. MEGA (no OAuth;
would require handling user passwords) and iCloud Drive (no public web API
without an Apple Developer server component) are documented infeasible in
`docs/CLOUD_BACKUP.md`. Cloud backup never replaces relay sync and relay
sync never depends on it.

## Known limitations (honest list)

1. At-rest data on an unlocked/shared device profile is readable by anyone with
   access to that browser profile. Password-lock protects the *key*, unlocked-tab
   access is the trust boundary. (Encrypting the whole doc at rest with the data
   key is possible future work — currently only the vault + sync payloads are wrapped.)
2. One identity per device profile (single vault). Multi-account switching is not supported.
3. Attachment blobs >5 MB stay local-only (documented cap); blob transfer needs
   reachable relays (chunks are relay events).
4. PBKDF2 instead of Argon2id (above).
5. Cross-tab writes converge via merge-on-persist + a Web Lock; two tabs writing
   truly simultaneously in the same instant can still race around the lock in
   browsers without `navigator.locks` (merge-on-persist closes the practical window).
