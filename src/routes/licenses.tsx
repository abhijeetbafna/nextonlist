import { createFileRoute } from "@tanstack/react-router";
import { LegalLayout } from "@/components/legal-layout";

export const Route = createFileRoute("/licenses")({
  head: () => ({
    meta: [
      { title: "Open-Source Licenses — NextOnList" },
      {
        name: "description",
        content:
          "NextOnList is MIT-licensed open-source. Third-party components and their licenses.",
      },
    ],
  }),
  component: LicensesPage,
});

function LicensesPage() {
  return (
    <LegalLayout title="Open-Source Licenses" updated="December 11, 2026">
      <h2>NextOnList itself</h2>
      <p>
        NextOnList is licensed under the <strong>MIT License</strong> (see the LICENSE file in the
        repository). You may use, copy, modify, and distribute it under those terms, including
        commercially, keeping the copyright and permission notices.
      </p>

      <h2>Third-party components (direct dependencies)</h2>
      <p>
        The application builds on open-source components under permissive licenses. No GPL/AGPL
        copyleft components are included in the shipped application. Summary by license (full texts
        ship with each package in node_modules and via their SPDX identifiers):
      </p>
      <ul>
        <li>
          <strong>MIT:</strong> React, React DOM, Vite, TanStack Router/Start/Query, Radix UI
          primitives, Tailwind CSS, Automerge, @noble/curves, @noble/hashes, @scure/base,
          @scure/bip39, qrcode, date-fns, recharts, sonner, cmdk, embla-carousel-react, input-otp,
          react-day-picker, react-hook-form, @hookform/resolvers, vaul, clsx, tailwind-merge,
          tw-animate-css, vite-tsconfig-paths, and most build tooling (eslint, prettier, vitest).
        </li>
        <li>
          <strong>Apache License 2.0:</strong> class-variance-authority; (development-only)
          TypeScript and Playwright.
        </li>
        <li>
          <strong>ISC:</strong> lucide-react icons.
        </li>
        <li>
          <strong>The Unlicense:</strong> nostr-tools.
        </li>
      </ul>
      <p>
        Transitive dependencies are likewise permissively licensed (MIT/Apache-2.0/BSD/ISC/Unlicense
        family) as of the December 2026 audit; `npm audit` runs in CI on every change and license
        additions are reviewed with dependency updates. Fonts: the UI uses system font stacks (no
        third-party web fonts are loaded).
      </p>
      <h2>Your content</h2>
      <p>
        Licenses above cover code and components, not your data. Tasks and files you create remain
        yours (see the Terms of Service).
      </p>
    </LegalLayout>
  );
}
