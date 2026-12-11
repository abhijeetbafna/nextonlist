# Architecture — NextOnList (local-first)

Status: Phases 1–5 and 8 implemented (audit, local-first foundation, cryptographic
identity, Automerge engine, Nostr sync with incremental events + device
certificates, Supabase removal). Phase 6 (WebRTC/QR pairing) implemented end-to-end
in UI (QR generate/scan, relay + paste signaling, approval, seed handoff) — not yet
browser-tested between two real devices. Phase 7 partial: device list/revocation UI
exists. See MIGRATION.md for the phase map and IMPLEMENTATION_AUDIT.md for the
independent audit that drove the hardening round.

## Component diagram

```
┌──────────────────────────────────────────────────────────────┐
│ UI (React 19 + TanStack Router; unchanged Supabase-era UI)   │
│   routes/*, components/*  ── consume React-Query hooks ──▶  │
├──────────────────────────────────────────────────────────────┤
│ Application service layer  src/lib/api.ts                    │
│   useTasks/useBuckets/useHabits/... (same hook surface)      │
│        │ writes                          ▲ reads (snapshot)  │
│        ▼                                 │                   │
│  ┌─────────────┐   ┌────────────────┐   │                   │
│  │ Identity Mgr│   │ Automerge doc  │───┘                   │
│  │ identity.ts │   │ sync/doc.ts    │                       │
│  │ phrase/vault│   │ sync/store.ts  │                       │
│  └─────┬───────┘   └───────┬────────┘                       │
│        │ encrypted vault   │ encoded snapshot (save())      │
│        ▼                   ▼                                 │
│  ┌────────────────────────────────────────┐                  │
│  │ IndexedDB  (local-db.ts)               │                  │
│  │  kv: vault, doc snapshot, sync meta    │                  │
│  │  attachmentBlobs: file bytes           │                  │
│  └────────────────────────────────────────┘                  │
│  Synchronization Manager (sync/sync.ts)                      │
│    pull → verify → decrypt → CRDT merge → publish            │
│        │                              │                      │
│        ▼                              ▼                      │
│  Nostr relay adapter          WebRTC adapter (planned)       │
│  sync/nostr.ts (kind 30078)   sync/pairing.ts (foundation)   │
│  public relays (no owner)     QR invite + ECDH seed wrap     │
└──────────────────────────────────────────────────────────────┘
```

## Data flow

- **Write path (offline-first):** UI hook mutation → `mutateDoc()` applies an
  Automerge change in-memory → snapshot `save()`d to IndexedDB → change listener
  schedules a debounced background sync. The network is never on the write path.
- **Read path:** hooks read a plain-object snapshot of the in-memory Automerge doc
  (`getDocSnapshot()`), denormalizing labels/attachment counts in `api.ts`.
- **Sync path:** timer/fetch → Nostr kind-30078 events for this account's doc id →
  signature + pubkey verified (`verifySyncEvent`) → AES-GCM decrypt with the data
  key → Automerge merge (both sides round-tripped through save/load to avoid wasm
  aliasing panics) → persist → publish merged snapshot back to all relays.
  "Synchronized" status is only set after a relay acknowledges (OK response),
  never on local queueing (spec §9).
- **Unlock path:** password → PBKDF2 → AES-GCM unwrap vault → seed in memory only →
  route guard (`_authenticated/route.tsx`) admits; lock/sign-out clears memory and
  unloads the doc (persisted bytes remain on device).

## Boundaries

- UI components depend only on `src/lib/api.ts` hooks (unchanged signatures) —
  no Nostr/WebRTC/IndexedDB/crypto imports in components, except Settings'
  device/sync section which uses `sync/sync.ts` status helpers.
- Transport is replaceable: `sync/nostr.ts` is the only file that talks to relays;
  `sync/doc.ts` knows nothing about Nostr; `sync/store.ts` knows nothing about relays.
- Attachment bytes never enter the Automerge doc; metadata rows do, blobs stay in
  the `attachmentBlobs` store (device-local until cross-device blob transfer ships).

## Stack choices (evaluated, spec §8 Step 4)

| Concern | Choice | Why / alternative rejected |
|---|---|---|
| CRDT engine | Automerge (`@automerge/automerge`) | Persistent doc model + change history fits per-record maps and snapshot/inspection needs; Yjs is excellent for shared text but its model is less suited to this record-map shape and its doc persistence story is DIY. Automerge WASM builds fine under Vite (verified). |
| Local storage | Hand-rolled IndexedDB wrapper (`local-db.ts`, zero deps) | Only kv + blob stores needed; Dexie would work but adds a dependency for ~150 lines. In-memory fallback for SSR/tests. |
| secp256k1/Schnorr | `@noble/curves` | Audited, tree-shakeable, no WASM. |
| BIP39 | `@scure/bip39` | Same ecosystem, standard vectors (see SECURITY.md). |
| Hashing/HKDF | `@noble/hashes` | Audited pure-TS implementations. |
| Password KDF | PBKDF2-HMAC-SHA256 ×600k via WebCrypto | Native + fast in every browser; OWASP-recommended count for SHA-256. Argon2id (wasm) is the documented upgrade path — see SECURITY.md. |
| Nostr | `nostr-tools` (finalize/verify events, SimplePool) | Maintained reference implementation; NIP-44 available but we encrypt with our data key (see SYNC_PROTOCOL.md). |
| QR/WebRTC | Planned (`qrcode` + RTCPeerConnection) | Foundation in `sync/pairing.ts`; UI/scanning pending. |
