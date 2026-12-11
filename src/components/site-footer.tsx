import { Link } from "@tanstack/react-router";
import { NextOnListLogo } from "@/components/bits";

const PRODUCT_LINKS = [
  { label: "Sign in", to: "/auth" },
  { label: "Create account", to: "/auth" },
  { label: "Dashboard", to: "/dashboard" },
] as const;

const LEGAL_LINKS = [
  { label: "Privacy Policy", to: "/privacy" },
  { label: "Terms of Service", to: "/terms" },
  { label: "Security", to: "/security" },
  { label: "Accessibility", to: "/accessibility" },
  { label: "Open-source licenses", to: "/licenses" },
] as const;

const PROJECT_LINKS = [
  { label: "Source code (GitHub)", href: "https://github.com/abhijeetbafna/nextonlist" },
  {
    label: "Security policy",
    href: "https://github.com/abhijeetbafna/nextonlist/blob/main/SECURITY.md",
  },
  {
    label: "Report a vulnerability",
    href: "https://github.com/abhijeetbafna/nextonlist/security/advisories/new",
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t bg-muted/30" aria-label="Site footer">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          <div className="flex items-center gap-2.5">
            <NextOnListLogo className="size-6" />
            <span className="font-display text-lg font-extrabold">NextOnList</span>
          </div>
          <p className="max-w-xs text-sm text-muted-foreground">
            Plan what's next. Track every small step — locally on your devices, encrypted as it
            syncs, with no account server.
          </p>
          <p className="text-sm text-muted-foreground">
            No tracking cookies. No ads. Your tasks stay on your devices unless you choose to sync
            them.
          </p>
        </div>

        <nav aria-label="Product" className="space-y-3">
          <h3 className="font-display text-sm font-bold">Product</h3>
          <ul className="space-y-2 text-sm">
            {PRODUCT_LINKS.map((l) => (
              <li key={l.label}>
                <Link
                  to={l.to}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Legal" className="space-y-3">
          <h3 className="font-display text-sm font-bold">Legal</h3>
          <ul className="space-y-2 text-sm">
            {LEGAL_LINKS.map((l) => (
              <li key={l.label}>
                <Link
                  to={l.to}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Project" className="space-y-3">
          <h3 className="font-display text-sm font-bold">Project</h3>
          <ul className="space-y-2 text-sm">
            {PROJECT_LINKS.map((l) => (
              <li key={l.label}>
                <a
                  href={l.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted-foreground">
          <p>
            © {new Date().getFullYear()} NextOnList contributors. Released under the MIT License.
          </p>
          <p>Local-first · Encrypted sync · No sale of personal information</p>
        </div>
      </div>
    </footer>
  );
}

export function MiniFooter() {
  return (
    <footer
      className="mx-auto w-full max-w-6xl px-4 pb-6 pt-2 text-xs text-muted-foreground"
      aria-label="Site footer"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-4">
        <span>© {new Date().getFullYear()} NextOnList</span>
        <Link to="/privacy" className="hover:text-foreground hover:underline">
          Privacy
        </Link>
        <Link to="/terms" className="hover:text-foreground hover:underline">
          Terms
        </Link>
        <Link to="/security" className="hover:text-foreground hover:underline">
          Security
        </Link>
        <Link to="/accessibility" className="hover:text-foreground hover:underline">
          Accessibility
        </Link>
        <span className="ml-auto">
          Your data is stored locally on this device and synced encrypted.
        </span>
      </div>
    </footer>
  );
}
