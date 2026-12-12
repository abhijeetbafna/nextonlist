import { createFileRoute } from "@tanstack/react-router";
import { LegalLayout } from "@/components/legal-layout";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — NextOnList" },
      {
        name: "description",
        content:
          "How NextOnList handles your information: local-first storage, encrypted sync, no tracking, no sale of personal information.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy" updated="December 11, 2026">
      <p>
        NextOnList is an open-source, <strong>local-first</strong> task application operated by the
        NextOnList contributors ("we", "us"). This policy explains what information exists, where it
        is stored, what (if anything) leaves your device, and the rights you have. It is written to
        cover major privacy regimes including the EU/UK GDPR, California CCPA/CPRA and similar US
        state laws, PIPEDA/Quebec Law 25, Brazil's LGPD, India's DPDPA, and comparable laws
        elsewhere. This page is general information about our practices, not legal advice.
      </p>

      <h2>1. The short version</h2>
      <ul>
        <li>
          <strong>There is no NextOnList account server and no NextOnList database.</strong> Your
          account is a cryptographic keypair generated on your device. Your tasks, habits, profile,
          and attachments are stored in your browser's IndexedDB.
        </li>
        <li>
          We do not run analytics, advertising trackers, session replay, or marketing pixels. Ever.
        </li>
        <li>
          <strong>We do not sell or share personal information</strong> for advertising or
          cross-context behavioral advertising, and we honor Global Privacy Control signals
          trivially because there is nothing to opt out of: no sale, no sharing, no targeted ads.
        </li>
        <li>
          If you enable synchronization, encrypted copies of your data are published to public Nostr
          relays
          <em> you configure</em> (defaults are community relays). Relays see ciphertext plus
          metadata (your public key, timing, sizes, your IP address while connected) — never
          plaintext tasks, your email, password, or recovery phrase.
        </li>
      </ul>

      <h2>2. Information you provide (stays largely on your device)</h2>
      <ul>
        <li>
          <strong>Email address (label only).</strong> Entered at sign-up and stored only inside
          your password-encrypted local vault. It is not your account identifier (your public key
          is), is never published to relays, and is not used to send email — there is no email
          verification or password-reset email service.
        </li>
        <li>
          <strong>Display name, avatar choice, timezone, theme and preferences</strong> — stored in
          your local profile/document. Avatar images you upload are stored locally as part of your
          profile.
        </li>
        <li>
          <strong>Your content</strong> — tasks, sub-tasks, descriptions, labels, habits, and
          attachments you create. Stored locally; replicated only as described in §4 if you enable
          sync.
        </li>
        <li>
          <strong>Recovery phrase.</strong> Generated on your device, shown to you once, never
          transmitted or stored by us in any form. We cannot recover it for you.
        </li>
      </ul>

      <h2>3. Information collected automatically</h2>
      <ul>
        <li>
          <strong>Hosting logs.</strong> The static host serving this website (e.g. Vercel)
          processes standard server logs that include your IP address, user-agent, requested URLs,
          and timestamps, for security and operations. We do not operate this infrastructure; see
          §6.
        </li>
        <li>
          <strong>Relay connection metadata (only if sync is on).</strong> Relays you connect to
          necessarily see your IP address while connected, and can observe event timing and sizes.
          Payloads are encrypted (see §4).
        </li>
        <li>
          <strong>STUN (only during device pairing).</strong> If you pair devices, your browser
          contacts a public STUN server (default: Google's) to discover network addresses; that
          server sees your IP address. No content is sent there.
        </li>
        <li>
          <strong>Avatar image service (only in Settings → Profile).</strong> The optional
          generated-avatar picker loads preview images from the DiceBear API (api.dicebear.com).
          That service receives your IP address, browser user-agent, and the avatar style/seed you
          preview. No account data is sent. Uploading your own image instead avoids this request
          entirely.
        </li>
        <li>
          <strong>Optional cloud backup (only if you connect a provider).</strong> Settings → Cloud
          backup can store encrypted backups in your own Google Drive, OneDrive, or Dropbox account
          using your own OAuth client ID with minimum scopes. The provider receives only ciphertext
          plus backup metadata (timestamps, sizes, version numbers) — never plaintext tasks,
          attachments, or keys. Disconnecting removes the locally stored token; revoke the app in
          your provider's settings to cut access entirely.
        </li>
        <li>
          <strong>No analytics.</strong> We do not collect usage analytics, crash reports, or
          telemetry, and the app makes no third-party requests beyond the items above. (An earlier
          version fetched a timezone list from a third-party API; that was removed — timezones now
          come from your browser's built-in Intl data.)
        </li>
      </ul>

      <h2>4. Synchronization and encryption</h2>
      <p>
        Synchronization uses Nostr relays as untrusted encrypted storage. Before anything leaves
        your device, your document is encrypted with an AES-256-GCM data key derived from your
        identity, and events are signed by your device key. Relays cannot read task titles,
        descriptions, notes, or attachment contents. Attachment blobs are transferred only as
        separately encrypted chunks. You choose the relays in Settings; using no relays ("Local
        only") means nothing is published anywhere.
      </p>

      <h2>5. Cookies and browser storage</h2>
      <ul>
        <li>
          <strong>No tracking cookies.</strong> We set no analytics, advertising, or fingerprinting
          cookies, and we load no third-party scripts on page load, so no cookie-consent banner is
          required for trackers — because there are none.
        </li>
        <li>
          <strong>One functional cookie</strong> may be set by the UI framework to remember whether
          the sidebar is collapsed (`sidebar_state`). It is strictly functional, contains no
          identifier, and is not used for tracking.
        </li>
        <li>
          <strong>Browser storage (not cookies):</strong> IndexedDB holds your vault, encrypted
          document snapshot, and attachment files; localStorage holds small UI preferences (theme,
          time format, sidebar state). Clearing site data in your browser erases the local copy —
          your encrypted backup export (§8) is the way to keep an independent copy. Your hosting
          provider may set its own strictly-necessary infrastructure cookies for
          security/load-balancing; we do not control those.
        </li>
      </ul>

      <h2>6. Who we share data with</h2>
      <ul>
        <li>
          <strong>Nobody, for our own purposes.</strong> We do not sell or share personal
          information.
        </li>
        <li>
          <strong>At your direction:</strong> relays you configure receive encrypted sync events
          (§4); a STUN server receives connection metadata during pairing (§3).
        </li>
        <li>
          <strong>Hosting provider:</strong> the company hosting this website processes server logs
          as our processor under its standard terms/DPA arrangements.
        </li>
        <li>
          <strong>Legal requirements:</strong> because we hold no central database of user data,
          there is essentially nothing for us to disclose — but hosting logs could be subject to
          lawful process directed at the host.
        </li>
      </ul>

      <h2>7. International transfers</h2>
      <p>
        Public relays and the hosting network operate globally; encrypted sync events may be stored
        on relays in many countries. Because payloads are end-to-end encrypted with keys only your
        devices hold, relays cannot read them, but metadata (public key, timing, size) is visible
        wherever a relay sits. If you need jurisdiction-pinned storage, run a relay you control and
        point the app at it; if that is not acceptable, keep synchronization off.
      </p>

      <h2>8. Retention, export, correction, and deletion (your rights)</h2>
      <ul>
        <li>
          <strong>Retention.</strong> Local data persists until you delete it or clear browser
          storage. Encrypted relay events persist until relays prune/replace them — we cannot force
          third-party relays to delete ciphertext, but without your keys it is unreadable.
        </li>
        <li>
          <strong>Access &amp; portability.</strong> Settings → "Export encrypted backup" downloads
          your full account data (document + attachments) as a single encrypted JSON file you can
          import on any device where you unlock/restore the same account.
        </li>
        <li>
          <strong>Correction.</strong> Edit your profile, tasks, and preferences directly in the app
          at any time.
        </li>
        <li>
          <strong>Deletion.</strong> Settings → Security &amp; data → "Delete local account &amp;
          data" irreversibly erases the vault, document, and attachments from this browser, and
          locks the identity. Encrypted copies already published to relays become permanently
          unreadable once the keys are gone; relays may retain the ciphertext until they prune it.
          Copies on your <em>other devices</em> are unaffected — delete them there too (or revoke
          that device, which also rotates the encryption keys so it cannot read future data).
        </li>
        <li>
          <strong>Other rights</strong> (opt-out/objection/restriction under GDPR-style laws;
          know/delete/correct/ limit under CCPA/CPRA and similar US state laws; access/rectification
          under LGPD/DPDPA/PIPEDA): because the self-service controls above cover the data we can
          reach, exercising rights is immediate and does not require contacting us. For anything
          else, contact us via the GitHub repository (see §11) and we will respond within 30 days
          (or sooner where local law requires).
        </li>
      </ul>

      <h2>9. Legal bases (EU/UK/Brazil-style framing)</h2>
      <ul>
        <li>
          Providing the app you chose to run: performance of the service / contract-equivalent.
        </li>
        <li>
          Security of the service (hosting logs, credential-safe design): legitimate interests.
        </li>
        <li>
          Optional synchronization and pairing: your explicit configuration and consent,
          withdrawable by turning sync off or removing relays.
        </li>
      </ul>

      <h2>10. Children's privacy</h2>
      <p>
        NextOnList is a general productivity tool and is not directed at children. Do not use it if
        you are under 13 (US COPPA) — or under 16 where that age applies under EU/UK rules — unless
        a parent/guardian consents and supervises. We do not knowingly collect children's personal
        data; because accounts are created locally without contacting us, we have no way to receive
        such data, and parents/guardians can delete local data at any time using §8.
      </p>

      <h2>11. Security, changes, and contact</h2>
      <p>
        We protect data with TLS in transit to relays/hosts, AES-256-GCM encryption with keys
        derived from your recovery phrase/password (PBKDF2-HMAC-SHA256, 600,000 iterations),
        per-device signing keys, and strict Content Security Policy headers. No security design
        protects against a compromised unlocked device — see the{" "}
        <a href="/security">Security page</a>. We will post material changes to this policy on this
        page with a new "Last updated" date before they take effect. Privacy questions and rights
        requests beyond the self-service controls above: open an issue or private security advisory
        on our GitHub repository (github.com/abhijeetbafna/nextonlist) — please do not post personal
        data in public issues.
      </p>
    </LegalLayout>
  );
}
