# Security Policy

NextOnList is a local-first application: accounts and data live in your browser
(IndexedDB), encrypted under a key derived from your recovery phrase/password.
There is no application-owned server to breach — but flaws in the client code
can still expose data on devices running it, so reports are taken seriously.

## Reporting a vulnerability

Please report privately via GitHub Security Advisories:
https://github.com/abhijeetbafna/nextonlist/security/advisories/new

Do not open a public issue for security vulnerabilities. Include:

- Affected component / file paths and versions (commit SHA if known)
- Reproduction steps and impact (what data/access is at risk)
- Whether exploitation requires an unlocked device, a malicious relay, or another precondition

Supported version: the latest `main` branch. Fixes are shipped as ordinary
commits; there is no separate security release train. Coordinated disclosure is
appreciated, but there is no bug-bounty program.

## Design background

- Threat model, cryptographic design, device/revocation model, and known
  limitations: [`docs/SECURITY.md`](docs/SECURITY.md)
- Public summary without account: https://nextonlist.com/security (when deployed)
- Independent implementation audit: [`docs/IMPLEMENTATION_AUDIT.md`](docs/IMPLEMENTATION_AUDIT.md)

Please do not test against public Nostr relays with crafted high-volume events
or against other users' data. Relay abuse testing belongs on relays you control.
