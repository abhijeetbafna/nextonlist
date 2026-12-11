import { createFileRoute } from "@tanstack/react-router";
import { LegalLayout } from "@/components/legal-layout";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — NextOnList" },
      {
        name: "description",
        content:
          "Terms for using NextOnList: local-first accounts, recovery-phrase responsibility, acceptable use, and the free service as provided.",
      },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalLayout title="Terms of Service" updated="December 11, 2026">
      <h2>1. Agreement</h2>
      <p>
        By creating a local account or using NextOnList ("the Service"), operated by the NextOnList
        contributors ("we", "us") as open-source software, you agree to these Terms and our{" "}
        <a href="/privacy">Privacy Policy</a>. If you do not agree, do not use the Service.
      </p>

      <h2>2. Eligibility</h2>
      <p>
        You must be at least 13 years old (or 16 where that minimum applies, e.g. under GDPR in some
        countries), or use the Service with verifiable parental consent and supervision. You confirm
        you can legally enter into this agreement where you live.
      </p>

      <h2>3. Your local account and recovery phrase — please read</h2>
      <ul>
        <li>
          Accounts are cryptographic identities stored only on your devices. There is no
          password-reset email and no support flow that can restore your account for you.
        </li>
        <li>
          <strong>
            Your 24-word recovery phrase is the only way to restore your account on a new device.
          </strong>{" "}
          Anyone who obtains it can restore your account. Store it offline and treat it like a
          master key.
        </li>
        <li>
          If you lose the phrase and no enrolled device remains available to you, your synced data
          may become <strong>permanently unrecoverable</strong>. We cannot change this — we hold no
          copy of your keys.
        </li>
        <li>
          You are responsible for activity under your account/devices and for safeguarding your
          password and phrase. Lock the app on shared devices.
        </li>
      </ul>

      <h2>4. The Service (free; no billing)</h2>
      <p>
        NextOnList is currently free and open-source (MIT License for the code). There are no
        subscriptions, payments, auto-renewals, or cancellation flows because nothing is charged. If
        paid features are ever introduced, pricing, renewal, and cancellation terms will be
        presented before purchase and cancellation will be as easy as signup, as required by
        applicable consumer law.
      </p>

      <h2>5. Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>Use the Service in violation of applicable law;</li>
        <li>Upload or sync malware, or use relays/attachments to distribute harmful content;</li>
        <li>
          Probe, scan, or bypass security controls beyond responsible security research disclosed
          under our Security Policy;
        </li>
        <li>
          Abuse public Nostr relays (spam, flooding, or unlawful content) — relays are community
          infrastructure governed by their own policies;
        </li>
        <li>Impersonate others or misrepresent your identity or affiliation.</li>
      </ul>

      <h2>6. Your content</h2>
      <p>
        You retain ownership of everything you create or upload. Because the Service is local-first,
        you do not grant us a license to host your content on our servers — we have none. When you
        enable synchronization or pairing, you direct your devices to publish{" "}
        <strong>encrypted</strong> copies to relays you configure and to transfer data directly to
        devices you approve; those transfers happen solely to provide the sync you requested. You
        are responsible for ensuring you have the right to store and sync any content you add.
      </p>
      <p>
        Copyright/illegal-content notices: because content is end-to-end encrypted and device-held,
        we cannot review or remove user content from relays. If you believe content accessible
        through sync infringes your rights, contact the relevant relay operators and use the
        reporting path in our <a href="/security">Security page</a>; we will cooperate with valid
        legal process directed at us.
      </p>

      <h2>7. Third-party services</h2>
      <p>
        Public Nostr relays, the website host, and (during pairing) a public STUN server are
        independent third-party services with their own terms and availability. We do not guarantee
        sync delivery, relay retention, or WebRTC connectivity (which may require relays or TURN
        infrastructure we do not provide). The app remains fully usable locally when third parties
        are unavailable.
      </p>

      <h2>8. Intellectual property</h2>
      <p>
        NextOnList code is available under the MIT License (see <a href="/licenses">Licenses</a>).
        Third-party components remain under their respective licenses. Nothing in these Terms
        transfers ownership of your content to us.
      </p>

      <h2>9. Disclaimer and limitation of liability</h2>
      <p>
        To the maximum extent permitted by applicable law, the Service is provided{" "}
        <strong>"as is"</strong> and <strong>"as available"</strong>, without warranties of any
        kind. To the maximum extent permitted by law, neither party is liable for indirect,
        incidental, special, or consequential damages. Our total aggregate liability arising from
        the Service is limited to the greater of the amounts you paid us for the Service in the 12
        months before the claim or USD $100.
      </p>
      <p>
        <strong>Mandatory consumer rights carve-out:</strong> nothing in these Terms limits rights
        or liabilities (such as liability for fraud, gross negligence, or non-waivable statutory
        consumer warranties) that cannot legally be limited under the laws of your country of
        residence.
      </p>

      <h2>10. Termination and your data</h2>
      <p>
        You may stop using the Service at any time and export an encrypted backup first (Settings →
        Export encrypted backup). Deleting local data (Settings → Delete local account &amp; data)
        permanently removes the account from that browser. We may suspend hosted components (e.g.
        the website) for security or legal reasons; the open-source code and your local data remain
        yours.
      </p>

      <h2>11. Changes and governing law</h2>
      <p>
        We may update these Terms; material changes will be posted here with a new "Last updated"
        date, effective on that date (we aim to give reasonable notice for significant changes).
        These Terms are governed by the laws of the jurisdiction in which the project maintainer is
        based, without overriding mandatory consumer protections in your country of residence. Legal
        contact via the GitHub repository linked in the footer.
      </p>
    </LegalLayout>
  );
}
