# Device Pairing & Device Management

Status: **implemented end-to-end in UI** (not yet exercised between two physical
browsers — see TESTING.md). Existing device: Settings → "Show pairing invite (QR,
10 min)" renders a QR (`qrcode`), lists relay-delivered pairing requests with
Approve/Reject, and accepts pasted offers. New device: auth screen "Pair this
device" scans QR via `BarcodeDetector` where available (paste fallback
everywhere), sends a WebRTC offer as a NIP-44-encrypted relay event, polls for
the encrypted answer (paste fallback), receives the ECDH-wrapped **data key**
(never the root seed) plus a chained enrollment certificate and the snapshot
over the DataChannel after explicit approval, then sets a local password.
Invites are single-use (nonce consumption tracked) and expire in 10 minutes.
Restoring by recovery phrase remains a fully supported alternative (that path
intentionally produces a root-holding device).

## Implemented primitives

- `createPairingInvite(pubkeyHex)` → `{purpose:"nextonlist-pairing", pubkeyHex,
  deviceId, nonceHex(16B random), exp}` (10-minute TTL), base64url-encoded JSON
  as the QR/paste payload. Contains **no secret material**.
- `parsePairingInvite(code)` → validates shape + expiry; rejects expired/garbage.
- `createDeviceKeypair()` → ephemeral secp256k1 device keypair for enrollment.
- `wrapSeedForPubkey(bytes, devicePubHex)` → ECDH(ephemeral, device) → HKDF →
  AES-GCM wrap of arbitrary key bytes (now used for the **data key**; legacy
  seed-wrap messages from older builds are still accepted on enrollment).
  `unwrapSeedWithPrivkey` reverses it. Tested round-trip in `sync.test.ts`.

## Target flow (QR + WebRTC, with Nostr rendezvous optional)

1. Device A (unlocked) → Settings → "Add device" → creates invite (above),
   renders it as QR (library: `qrcode` — to be added with the UI step).
2. Device B opens enrollment → scans/pastes code → `parsePairingInvite` →
   generates ephemeral device keypair → starts WebRTC offer.
   *A QR payload alone cannot complete signaling*: B's answer must get back to A.
   Two supported channels, in order: (a) B publishes its SDP answer as a
   kind-30078-style Nostr event addressed to A's pubkey (NIP-44 to A, tag
   `["p", A]` + pairing nonce) for A to poll; (b) manual copy/paste of the
   answer code if relays are unreachable (same payloads, human-transported).
3. A polls for the answer (or user pastes), completes the DataChannel, shows a
   confirmation screen on **both** devices (device id + short fingerprint of the
   shared secret) — user confirms on A.
4. A sends: enrollment certificate (signed by A's device key) + account data
   key wrapped to B's pubkey (`wrapSeedForPubkey`) + current Automerge snapshot
   bytes over the DataChannel. The root seed never leaves A.
5. B unwraps the data key → stores a seedless vault under a password B sets →
   installs the snapshot → both devices sync normally thereafter. B can
   chain-enroll further devices but cannot issue root certificates.
6. Invites are single-use: A deletes/consumes the nonce after enrollment;
   expiry enforced by `exp`. Replay of the QR after consumption is rejected
   because A no longer responds to that nonce.

WebRTC notes: public STUN (`stun:stun.l.google.com:19302`) suffices for many
home networks; symmetric NATs will need TURN (paid) — that breaks the zero-cost
requirement, which is why relays + phrase restore remain the guaranteed fallback
(see ZERO_COST_INFRASTRUCTURE.md). TURN is **not** bundled; failure must degrade
to copy/paste signaling or phrase restore, never to a dead end.

## Device credentials & revocation (implemented, spec §2.7/§12.3)

Implemented in `src/lib/sync/device.ts`: each device generates its own signing
keypair (stored only inside its password-wrapped vault). Two authorization
paths: root-signed certificates (`device-auth:`, issued on phrase-holding
devices) and **chained enrollments** (`device-enroll:`, signed by the
enrolling device's key). Sync acceptance walks the chain to the root and
applies revocation-time cutoffs to both enrollments and events — a revoked
paired device cannot re-enroll itself (fresh keys included) or keep syncing.
Revocation events are root-signed, so revoking requires a root-holding
device; Settings shows devices and revokes non-current ones where possible.
Legacy root-signed events remain accepted for backward compatibility.

Honest limits (also in the Settings UI copy):
- Revocation stops **future** sync acceptance once other devices see it, and
  rotates the data-key epoch (see SECURITY.md "Encryption-key rotation"):
  the revoked device cannot decrypt data encrypted after the rotation. It
  keeps whatever it already downloaded — revocation is not retroactive
  erasure, and pre-rotation ciphertext stays readable to it.
- An offline revoked device won't learn of revocation until it reconnects.
- Phrase-restored devices hold the root seed by definition and can mint root
  certs indistinguishably from a legitimate new device; against root holders
  revocation is advisory until account rotation. Paired devices hold no root
  seed and are fully excludable. See SECURITY.md.
