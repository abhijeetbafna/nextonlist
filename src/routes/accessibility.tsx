import { createFileRoute } from "@tanstack/react-router";
import { LegalLayout } from "@/components/legal-layout";

export const Route = createFileRoute("/accessibility")({
  head: () => ({
    meta: [
      { title: "Accessibility — NextOnList" },
      {
        name: "description",
        content:
          "NextOnList accessibility statement: WCAG 2.1 AA target, built-in support, known limitations, and how to report accessibility barriers.",
      },
    ],
  }),
  component: AccessibilityPage,
});

function AccessibilityPage() {
  return (
    <LegalLayout title="Accessibility Statement" updated="December 11, 2026">
      <p>
        NextOnList aims to conform to the{" "}
        <strong>Web Content Accessibility Guidelines (WCAG) 2.1 Level AA</strong>, consistent with
        the US ADA/Section 508, the European Accessibility Act (EN 301 549), the UK Equality Act,
        and Canada's AODA. Accessibility is a work in progress; this statement describes the current
        state honestly, including known gaps.
      </p>

      <h2>What we do</h2>
      <ul>
        <li>
          Semantic structure: native buttons/links/inputs, labelled form controls, landmarks
          (header/nav/main/footer), and a declared page language.
        </li>
        <li>
          Full keyboard operation for core flows (sign-up, sign-in, recovery, tasks, settings) with
          visible focus indicators — no keyboard traps in dialogs.
        </li>
        <li>
          Text-based alternatives: every task action available by drag-and-drop on the board is also
          available as buttons/menus in list views; status is never conveyed by color alone
          (priority/status also have text labels).
        </li>
        <li>Responsive layout that remains usable at 200% browser zoom and on narrow screens.</li>
        <li>Images carry meaningful alternative text; decorative images are marked accordingly.</li>
      </ul>

      <h2>Known limitations</h2>
      <ul>
        <li>
          Charts (productivity insights) present data visually; each chart is accompanied by a text
          summary of the same numbers, but chart internals (hover tooltips) are not fully
          screen-reader navigable.
        </li>
        <li>
          Board cards can be moved by drag-and-drop or by the explicit Start / Hold / Complete / To
          Do buttons on each card; list views offer the same controls.
        </li>
        <li>
          QR pairing includes a paste-the-code alternative for people who cannot use a camera, and
          recovery-phrase restore works without any camera.
        </li>
        <li>Some dialogs and menus are still being audited for focus management edge cases.</li>
      </ul>

      <h2>Feedback</h2>
      <p>
        If you encounter an accessibility barrier, please open an issue on our GitHub repository
        (github.com/abhijeetbafna/nextonlist) describing the page, the assistive technology/browser
        you used, and what happened. We aim to respond within 14 days and to fix verified barriers
        in the normal release flow.
      </p>
    </LegalLayout>
  );
}
