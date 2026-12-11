# Zero-Cost Infrastructure

Goal: no application-owned backend, no mandatory paid services (spec §6).
"Zero cost" ≠ "guaranteed availability": every external below can degrade or
disappear; the app must (and does) remain fully usable locally when they do.

| Dependency | Role | Cost | Limits / failure mode |
|---|---|---|---|
| Public Nostr relays (default: `relay.damus.io`, `nos.lol`, `relay.nostr.band`) | Encrypted sync snapshots (kind 30078) | Free, volunteer-run | No retention guarantee; may rate-limit, reject large events (~100 KB+ varies by relay), or go offline. Mitigation: multi-relay publish, ack-gated status, local-first reads/writes, phrase+snapshot restore only as good as relay retention. Snapshot payload grows with history — incremental change transport (`doc.ts` helpers) is the planned relief valve. |
| Public STUN (`stun.l.google.com:19302`) — pairing only | NAT traversal hints for WebRTC | Free (Google-operated) | Not guaranteed; symmetric NATs fail without TURN — pairing then falls back to pasted signaling codes or phrase restore. |
| TURN relay | WebRTC relaying for hard NATs | **Would cost money — not bundled** | Pairing falls back to relay-signaled/manual signaling + phrase restore instead of requiring paid TURN. Revisit only with explicit approval (spec §6). |
| Static hosting (Vercel/free tiers, any static host) | Serves the built frontend + SSR shell | Free tier sufficient | The app holds no server secrets; hosting compromise serves modified JS (supply-chain risk inherent to web apps — prefer pinned deps + CI audit gate, already in place). |
| Browser IndexedDB | Primary storage | Free; quota = browser- and device-dependent (often hundreds of MB+, evictable under pressure in some browsers) | Clearing site data = losing local data (phrase + relay snapshots are the recovery path). Attachment blobs are the main quota consumer. |
| JS libraries | noble/scure/automerge/nostr-tools | OSS, vendored via npm lockfile | `npm audit` gated in CI. |

Explicitly **not** used: Supabase/Firebase/Drive/Microsoft accounts, app-owned
relays, paid push/notification services, analytics. Push notifications and
email delivery are out of scope by design (no server exists to send them).
