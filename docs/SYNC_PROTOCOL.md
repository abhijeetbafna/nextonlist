# Sync Protocol — Automerge over Nostr

Status: implemented (`src/lib/sync/{doc,store,nostr,sync,device,attachments}.ts`).
Transport is **incremental-first with snapshot compaction**: pushes send framed
Automerge changes (`encodeChangesSince`, `[u32LE len][change]…`) as unique-`d`
events, falling back to a full snapshot every 20 increments or when changes
outgrow the snapshot. Pull = merge snapshots, then apply increments with
retry-until-progress passes (out-of-order tolerant). This fixes the audit's C-1:
the old snapshot-only design shared one replaceable `d` across devices, so a
relay could overwrite a not-yet-merged version.

## Document model

One Automerge document per account; `meta.docId` = account pubkey hex (stable
across devices, reused as the Nostr `d` tag). Maps keyed by record id:

```
tasks        Record<id, StoredTask>          buckets     Record<id, Bucket>
labels       Record<id, Label>               taskLabels  Record<"<task>:<label>", link>
attachments  Record<id, Attachment>          habits      Record<id, Habit>
habitLogs    Record<id, HabitLog>            notifications Record<id, AppNotification>
profile      StoredProfile | null            meta        { docId, createdAt }
```

Deletions are CRDT map deletes (tombstone semantics inherent to Automerge):
concurrent edit-vs-delete resolves per Automerge's per-key conflict rules
(last-writer-wins per scalar, delete removes the key). Task ordering is the
`position` field (LWW per task); simultaneous profile edits are per-field LWW.
No whole-dataset overwrite ever happens — merges are always `merge(local, remote)`
with both sides freshly decoded from bytes (see the aliasing note in `doc.ts`).

Status on Todo: `on_hold` is now a real stored status (the old `[ON_HOLD]`
description sentinel is gone for local data; `shapeTask` still translates any
legacy `recurrence === "on_hold"` rows if old data is ever imported).

## Wire format (Nostr)

- Kind **30078** (NIP-78 app data, parameterized replaceable). Signer = the
  publishing **device key** (cert-verified, §SECURITY) or, legacy, the root key.
- Two event shapes: **snapshot** (`d=<docId>`, content = encrypted `Automerge.save`)
  and **incremental** (`d=<docId>:inc:<head16>`, tags `heads`/`base`, content =
  encrypted framed changes). Unique increment `d` tags mean devices can never
  overwrite each other's increments on a relay.
- Content: `v2.<epoch>.<nonceB64>.<ctB64>` — AES-256-GCM under the **current
  key epoch** (§SECURITY "Encryption-key rotation"). Legacy `v1.…` payloads
  are epoch 0 and remain decryptable history. On pull, root-signed
  `key-epoch:<n>` announcements and per-device `key-wrap:<n>:<pubkey>` events
  are processed before decryption; a device that knows a rotation happened
  but lacks the new key pauses publishing instead of encrypting under the
  old (revoked-device-known) key.
- Published to **all** configured relays; `synchronized` only after every relay
  acks, `published-partial` if only some do (8 s/relay timeout). Relay list is
  editable in Settings. Defaults: `wss://relay.damus.io`, `wss://nos.lol`,
  `wss://relay.nostr.band`.
- Pull is two-phase: fetch root-authored events (certs + legacy), build the
  device registry, then fetch device-signed events. Signature + certificate
  chain + revocation state are verified before decrypt/merge. Undecryptable,
  foreign, or revoked-device events are skipped, never fatal.
- Triggering: after unlock, after every local mutation (1.5 s debounce, with a
  rerun queue if a sync is already running), and manually via Settings. Status
  machine: `local-only → sync-pending → synchronizing → synchronized |
  published-partial | offline | sync-error` (kv `sync-status`, shown in Settings).
- Attachments ride the same rails: 32 KiB encrypted chunk events
  (`d=attachment:<metaId>:<index>`, SHA-256 in metadata + integrity-checked on
  assembly), resumable via per-blob publish markers, ≤5 MB syncable cap.

## What relays can observe (metadata leakage, spec §2.3)

Account pubkey, doc id (= pubkey), event timing, ciphertext size (≈ data volume
and change cadence), your IP when connected, and tag `client`. They cannot read
tasks/profile/email, forge events (Schnorr signatures), or plausibly alter
payloads undetected (AES-GCM tag). Padding/size bucketing is future work.

## Status semantics (what each state does and does not prove)

| UI status | Meaning | Proves | Does NOT prove |
|---|---|---|---|
| Local only | Never published | Data is safe in this browser only | Anything about other devices |
| Sync pending | Local changes queued for publishing | — | — |
| Synchronizing… | Pull/push in flight | — | — |
| Published to all relays | Every configured relay acked (OK) the encrypted event | Relays accepted storage of that ciphertext at that moment | Permanence, retrieval, or merge by another device |
| Published to some relays | ≥1 ack, others failed/timed out | Partial replication | The unreachable relays have it |
| Offline — changes queued locally | No relay acked | Local data intact | — |
| Sync error | Unexpected failure (see error text) | — | — |

There is **no read-receipt mechanism**: no state means "another device
retrieved and merged your changes", because relays cannot attest to that.
Settings shows "relays last checked" (last successful pull) separately from
"last published". To confirm convergence, open the other device and look.

## Reliability rules honored

- Local ops never wait on network; failed publishes keep the local snapshot and
  retry on next trigger (status `offline` with the error shown).
- Relays are treated as untrusted caches, never as the database: the IndexedDB
  snapshot is authoritative locally. A restored-from-phrase device with *no*
  reachable relay holding a snapshot starts empty + seeded defaults (documented
  in MIGRATION.md) — phrase recovery restores identity, relays restore data.
- Duplicate events: parameterized-replaceable kind means relays keep the newest;
  merges are idempotent regardless.
