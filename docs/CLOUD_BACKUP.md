# Optional Cloud Backup & Sync — Architecture

Status: implemented (engine + Google Drive / OneDrive / Dropbox adapters).
Cloud backup is **optional and separate from Nostr sync**: nothing changes
about relay sync, identity, or account creation. No account is ever required
to use the app; providers are connected later, from Settings → Cloud backup.

## Security design

- **Encrypted before upload.** Backups reuse the existing v2 backup format
  (`src/lib/backup.ts`): the full Automerge document (and optionally
  attachment blobs) is serialized, then AES-256-GCM encrypted with the
  account data key (current epoch). Providers store only ciphertext plus a
  plaintext *manifest sidecar* containing metadata only (name, generation,
  timestamp, size, SHA-256 of the ciphertext file, attachment flag, device
  id, doc heads). No plaintext tasks, notes, attachments, phrases, or keys
  ever leave the device.
- **Integrity.** The manifest SHA-256 is verified against the downloaded
  bytes before decryption; mismatch aborts restore untouched.
- **Tokens.** OAuth access/refresh tokens are stored in IndexedDB encrypted
  with the account data key (`encryptWithDataKey`). Client IDs are public
  identifiers (stored plain). Tokens are only usable while unlocked.
- **Minimum scopes.** Google: `drive.file` (only files this app creates).
  OneDrive: `Files.ReadWrite.AppFolder` + `offline_access`. Dropbox:
  `files.metadata.read`, `files.content.read`, `files.content.write` under a
  dedicated `/NextOnList Backups` folder.
- **Restore safety.** Preview (date, generation, task/attachment counts)
  always precedes restore. Merge is the default (CRDT merge, nothing
  discarded); replace requires an explicit checkbox confirm, refuses
  cross-account backups, and uses an exact document swap
  (`replaceDocExact`). Conflicting generations (both sides changed since the
  last backup) are flagged in the preview.
- **Versions.** Each backup is a new timestamped file + manifest (manifest
  written last as the commit marker, so interrupted uploads never appear as
  valid versions). The 10 newest versions are kept; older ones are pruned.

## Provider adapters (`src/lib/cloud/`)

Common interface (`types.ts`): `buildAuthorizeUrl`, `exchangeCode` /
`refreshToken` (PKCE code flow), `validateToken`, `listBackups`, `upload`
(resumable/chunked), `download`, `deleteBackup`. No provider SDKs — plain
`fetch` against provider REST APIs, so no new runtime dependencies and no CSP
exceptions. OAuth runs in a popup; `/cloud-callback` hands tokens to the
opener window via `postMessage` (the opener holds the unlocked session and
encrypts them). There is deliberately **no shared/embedded OAuth client**:
each user registers their own free OAuth app (guided in Settings) because a
local-first app has no backend to hold a client secret, and PKCE makes
secrets unnecessary. Setup steps per provider are shown in the Settings UI.

| Provider | Flow | Upload | Refresh | Status |
|---|---|---|---|---|
| Google Drive | Implicit token (`drive.file`) | Resumable protocol, 8 MiB chunks | None (reconnect on expiry) | Implemented |
| Microsoft OneDrive | PKCE code + `offline_access` | Simple PUT ≤4 MiB, else `createUploadSession` 640 KiB ranges | Yes | Implemented |
| Dropbox | PKCE code + offline access | Single upload ≤8 MiB, else upload-session appends | Yes | Implemented |
| MEGA | — | — | — | **Not implemented** (below) |
| iCloud Drive | — | — | — | **Not implemented** (below) |

## MEGA and iCloud feasibility

- **MEGA:** MEGA offers no OAuth for third-party web apps. Access requires
  implementing MEGA's client-side crypto login (username/password → master
  key) via unofficial libraries (e.g. `megajs`), which would mean handling
  the user's MEGA password in our app — unacceptable and against MEGA's
  terms for third-party clients. Not implemented; documented limitation.
- **iCloud Drive:** Apple exposes no public OAuth/API for arbitrary web apps
  to read/write a user's iCloud Drive. CloudKit web services require an
  Apple Developer account, a configured container, and dashboard-issued API
  tokens (and effectively a server component). Infeasible for a no-backend
  local-first web app. Not implemented.

## Automatic backup

Optional toggle. Triggers: debounced (90 s) after local data changes, on
startup (after unlock + first sync), on reconnect (`online`), and when the
tab becomes visible/active again. Single-flight (concurrent triggers share
one upload), skipped when document heads are unchanged since the last
backup, and throttled to avoid repeat attempts. Browsers cannot run code
while closed — automatic backup only happens while the app is open (stated
in the UI). Manual “Back up now” always works when connected.

## Limitations (honest list)

- Live-provider testing requires each developer's own OAuth client IDs;
  the engine is covered by unit tests with an in-memory fake provider
  (`src/lib/cloud/engine.test.ts`: encryption-at-rest, prune, tamper
  rejection, conflict preview, merge/replace, cross-account refusal,
  expired-token handling, single-flight). Real-account smoke tests are a
  manual step after registering client IDs.
- Google tokens expire after ~1 h with no refresh in the implicit flow;
  the UI surfaces “Reconnect needed”.
- Replace-restore bypasses merge-on-persist: other open tabs may re-merge
  their older in-memory doc on their next write. Close other tabs first.
- Backup file export/import (`.json` download) is unchanged and independent
  of all providers.
