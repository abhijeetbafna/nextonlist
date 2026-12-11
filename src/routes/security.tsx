import { createFileRoute } from "@tanstack/react-router";
import { LegalLayout } from "@/components/legal-layout";

export const Route = createFileRoute("/security")({
  head: () => ({
    meta: [
      { title: "Security — NextOnList" },
      {
        name: "description",
        content:
          "How NextOnList protects your data: cryptographic identity, encrypted local vault, device certificates, and responsible disclosure.",
      },
    ],
  }),
  component: SecurityPage,
});

function SecurityPage() {
  return (
    <LegalLayout title="Security" updated="December 11, 2026">
      <p>
        NextOnList has no account server and no central database to breach. Your identity is a
        secp256k1 keypair derived from a 24-word recovery phrase; your password unwraps an encrypted
        vault (PBKDF2-HMAC-SHA256, 600,000 iterations + AES-256-GCM) that lives only in your
        browser. Synchronization is end-to-end encrypted to public relays, which can see metadata
        (public key, timing, sizes) but never plaintext.
      </p>

      <h2>How we protect data</h2>
      <ul>
        <li>
          TLS everywhere (hosting + relay connections use wss/TLS 1.2+); strict security headers
          (CSP, HSTS, nosniff, frame protections).
        </li>
        <li>
          Domain-separated keys: signing, data-encryption, and pairing keys are derived
          independently (HKDF) so they cannot be substituted for one another.
        </li>
        <li>
          Per-device signing keys with root-signed certificates or device-chained enrollments;
          revocation events cut off a device's future sync.
        </li>
        <li>
          Vault records are integrity-checked before use; corrupted or tampered records fail closed
          with a clear error.
        </li>
        <li>No analytics, advertising, or session-replay scripts are loaded at any time.</li>
      </ul>

      <h2>Honest limitations</h2>
      <ul>
        <li>
          An unlocked device (or one compromised by malware/a malicious browser extension, or XSS in
          the app origin) can read the data it has synced. Encryption does not protect against an
          attacker who controls the running browser.
        </li>
        <li>
          Your recovery phrase is a bearer secret: anyone who has it can restore the account. Keep
          it offline.
        </li>
        <li>
          Revocation stops future sync from a device once others see it; it cannot erase data that
          device already copied.
        </li>
        <li>
          Public relays observe metadata (public key, timing, ciphertext sizes) even though payloads
          are encrypted.
        </li>
      </ul>

      <h2>Reporting a vulnerability</h2>
      <p>
        Please report privately via GitHub Security Advisories at{" "}
        <a
          href="https://github.com/abhijeetbafna/nextonlist/security/advisories/new"
          target="_blank"
          rel="noreferrer"
        >
          github.com/abhijeetbafna/nextonlist/security/advisories/new
        </a>{" "}
        — please do not open public issues for security flaws, and please do not test against other
        users' data or flood public relays. Coordinated disclosure is appreciated. The full policy
        (supported versions, scope) is in{" "}
        <a
          href="https://github.com/abhijeetbafna/nextonlist/blob/main/SECURITY.md"
          target="_blank"
          rel="noreferrer"
        >
          SECURITY.md
        </a>{" "}
        in the repository, and the engineering threat model is in{" "}
        <a
          href="https://github.com/abhijeetbafna/nextonlist/blob/main/docs/SECURITY.md"
          target="_blank"
          rel="noreferrer"
        >
          docs/SECURITY.md
        </a>
        .
      </p>
    </LegalLayout>
  );
}
