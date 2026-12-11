import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  LayoutDashboard,
  ListTree,
  Menu,
  Repeat,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentUser } from "@/lib/identity/identity";
import { NextOnListLogo } from "@/components/bits";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "NextOnList — Plan what's next, real timelines" },
      {
        name: "description",
        content:
          "NextOnList keeps big goals and their sub-tasks on one timeline, with buckets, a board, habits and a dashboard that shows where your week went.",
      },
      { property: "og:title", content: "NextOnList — Plan what's next, real timelines" },
      {
        property: "og:description",
        content:
          "NextOnList keeps big goals and their sub-tasks on one timeline, with buckets, a board, habits and a dashboard that shows where your week went.",
      },
    ],
  }),
  component: Landing,
});

const FEATURES = [
  {
    icon: ListTree,
    title: "Nested sub-tasks",
    body: "Break a goal into steps that stay inside the parent's timeline.",
  },
  {
    icon: CalendarDays,
    title: "Calendar & board",
    body: "Month, week and day views plus a drag-and-drop status board.",
  },
  {
    icon: Repeat,
    title: "Habits & streaks",
    body: "Daily check-ins with a 30-day grid and streak counter.",
  },
  {
    icon: LayoutDashboard,
    title: "Insights",
    body: "Completion rate, priority mix and workload by week, month or year.",
  },
];

function Landing() {
  const navigate = useNavigate();
  const [navHidden, setNavHidden] = useState(false);
  const [navScrolled, setNavScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (currentUser()) navigate({ to: "/dashboard", replace: true });
  }, [navigate]);

  // Premium nav behavior (Premium Frontend UI §2.3/§5): glass header that
  // hides on scroll down and reveals on scroll up — transform/opacity only,
  // and disabled completely under prefers-reduced-motion.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setNavScrolled(y > 8);
      setNavHidden(y > lastY && y > 160);
      lastY = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const linkCls =
    "relative px-2.5 py-2 text-[#000000] transition-colors hover:text-[#2941e0] after:absolute after:inset-x-2.5 after:bottom-1 after:h-px after:origin-left after:scale-x-0 after:bg-[#2941e0] after:transition-transform after:duration-300 hover:after:scale-x-100";

  return (
    <div className="min-h-screen bg-white text-[#000000]">
      {/* Fellow top-nav: pure white, ink text — anchored regardless of hero */}
      <header
        className={`sticky top-0 z-40 grid min-h-14 grid-cols-[auto_1fr_auto] items-center px-6 text-[#000000] backdrop-blur-xl backdrop-saturate-150 transition-[transform,background-color,box-shadow] duration-300 ${
          navHidden ? "-translate-y-full" : "translate-y-0"
        } ${
          navScrolled
            ? "bg-white/80 shadow-[0_1px_0_0_rgba(0,0,0,0.08),0_12px_32px_-16px_rgba(0,5,36,0.25)]"
            : "bg-white/55 shadow-[0_1px_0_0_rgba(0,0,0,0.06)]"
        }`}
      >
        <span className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-[#2941e0] text-white shadow-sm">
            <NextOnListLogo className="size-4.5" />
          </span>
          <span className="font-display text-[17px] font-semibold tracking-tight max-[419px]:hidden">
            NextOnList
          </span>
        </span>
        <nav className="hidden items-center justify-center text-sm md:flex" aria-label="Primary">
          <div className="group relative">
            <a href="#features" className={`${linkCls} inline-flex items-center gap-1`}>
              Features
              <ChevronDown className="size-3.5 transition-transform duration-300 group-hover:rotate-180" />
            </a>
            {/* Mega-menu: rich hover preview of the feature grid */}
            <div className="invisible absolute left-1/2 top-full z-50 w-[540px] -translate-x-1/2 translate-y-1 pt-3 opacity-0 transition-[opacity,transform,visibility] duration-200 group-hover:visible group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:visible group-focus-within:translate-y-0 group-focus-within:opacity-100">
              <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[#d4d4d8] bg-white p-2 shadow-lift">
                {FEATURES.map((f) => (
                  <a
                    key={f.title}
                    href="#features"
                    className="rounded-xl p-3 transition-colors hover:bg-[#eff6ff]"
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-[#000000]">
                      <f.icon className="size-4 text-[#2941e0]" />
                      {f.title}
                    </span>
                    <span className="mt-1 block text-[13px] leading-5 text-[#526066]">
                      {f.body}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </div>
          <a href="#how-it-works" className={linkCls}>
            How it works
          </a>
          <a
            href="https://github.com/abhijeetbafna/nextonlist"
            target="_blank"
            rel="noreferrer"
            className={`${linkCls} inline-flex items-center gap-1`}
          >
            Open source
            <ArrowUpRight className="size-3.5" />
          </a>
        </nav>
        <div className="flex items-center gap-1.5">
          <Button
            asChild
            variant="ghost"
            className="hidden cursor-pointer px-3 text-[#000000] transition-colors hover:bg-[#eff6ff] hover:text-[#2941e0] sm:inline-flex"
          >
            <Link to="/auth">Sign in</Link>
          </Button>
          <Button
            asChild
            className="h-9 cursor-pointer bg-[#2941e0] px-4 text-white transition-transform duration-200 hover:scale-[1.03] hover:bg-[#1e33b3] active:scale-95"
          >
            <Link to="/auth">
              <span className="hidden sm:inline">Get started free</span>
              <span className="sm:hidden">Get started</span>
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="cursor-pointer text-[#000000] hover:bg-[#eff6ff] md:hidden"
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </Button>
        </div>
        {mobileOpen && (
          <nav
            className="col-span-3 flex flex-col gap-1 border-t border-black/5 py-3 text-sm md:hidden"
            aria-label="Mobile"
          >
            <a
              href="#features"
              className="rounded-lg px-3 py-2.5 hover:bg-[#eff6ff]"
              onClick={() => setMobileOpen(false)}
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="rounded-lg px-3 py-2.5 hover:bg-[#eff6ff]"
              onClick={() => setMobileOpen(false)}
            >
              How it works
            </a>
            <a
              href="https://github.com/abhijeetbafna/nextonlist"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-lg px-3 py-2.5 hover:bg-[#eff6ff]"
            >
              Open source <ArrowUpRight className="size-3.5" />
            </a>
            <Link
              to="/auth"
              className="rounded-lg px-3 py-2.5 font-medium hover:bg-[#eff6ff]"
              onClick={() => setMobileOpen(false)}
            >
              Sign in
            </Link>
          </nav>
        )}
      </header>

      {/* Fellow hero register: deep navy → violet-indigo, white display type */}
      <section className="hero-fellow px-6 pt-16 pb-20 text-center text-white sm:pt-24">
        <span className="inline-flex items-center rounded-full bg-[#eff6ff] px-4 py-2 text-xs font-medium tracking-wide text-[#2941e0]">
          Local-first · encrypted sync · no account server
        </span>
        <h1 className="mx-auto mt-8 max-w-4xl font-display text-[42px] leading-[1.15] font-medium tracking-tight sm:text-[66px] sm:leading-[80px]">
          Plan the big thing. Track every small step.
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-[20px] leading-[30px] font-medium text-white/85">
          Hierarchical tasks with real start and end windows, buckets, labels, habits — and a
          dashboard that finally tells you where the week went.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Button
            asChild
            size="lg"
            className="h-11 cursor-pointer bg-[#2941e0] px-6 text-white hover:bg-[#1e33b3]"
          >
            <Link to="/auth">Get started free</Link>
          </Button>
          <Button
            asChild
            variant="outline"
            size="lg"
            className="h-11 cursor-pointer border-white/50 bg-transparent px-6 text-white hover:bg-white/10 hover:text-white"
          >
            <a href="#how-it-works">How it works</a>
          </Button>
        </div>

        {/* Product preview card floating on the gradient (Fellow screenshot-card) */}
        <div
          className="screenshot-card mx-auto mt-16 max-w-3xl p-5 text-left sm:p-6"
          aria-hidden="true"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              {
                title: "To Do",
                items: ["Ship launch checklist", "Book venue visit"],
                dot: "#526066",
              },
              {
                title: "In Progress",
                items: ["Draft announcement", "Review timeline"],
                dot: "#2941e0",
              },
              { title: "Done", items: ["Outline goals", "Set first milestones"], dot: "#00574a" },
            ].map((col) => (
              <div key={col.title} className="rounded-[10px] bg-[#eff6ff] p-3">
                <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#273238] uppercase">
                  <span className="size-2 rounded-full" style={{ backgroundColor: col.dot }} />
                  {col.title}
                </p>
                <ul className="mt-3 space-y-2">
                  {col.items.map((item) => (
                    <li
                      key={item}
                      className="rounded-lg border border-[#d4d4d8] bg-white px-3 py-2 text-sm font-medium text-[#000000]"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Hard register break: pure white canvas below the fold */}
      <main className="bg-white">
        <section id="how-it-works" className="mx-auto max-w-5xl scroll-mt-20 px-6 pt-20">
          <h2 className="text-center font-display text-[40px] leading-[48px] font-medium">
            How it works
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-base leading-6 text-[#3f3f46]">
            Your account is a cryptographic identity that lives on your devices — there is no
            central server holding your tasks.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {[
              {
                step: "1",
                title: "Create your identity",
                body: "Sign up with a password and save your 24-word recovery phrase offline. It is the only way to restore your account.",
              },
              {
                step: "2",
                title: "Plan everything locally",
                body: "Tasks, sub-tasks, habits and attachments are stored in your browser and work fully offline.",
              },
              {
                step: "3",
                title: "Sync encrypted, any device",
                body: "Changes sync end-to-end encrypted via public relays, or pair a new device by QR — relays never see your tasks.",
              },
            ].map((s) => (
              <article key={s.step} className="surface-card p-6">
                <span className="grid size-8 place-items-center rounded-full bg-[#2941e0] text-sm font-semibold text-white">
                  {s.step}
                </span>
                <h3 className="mt-4 font-display text-xl font-medium">{s.title}</h3>
                <p className="mt-2 text-base leading-6 text-[#3f3f46]">{s.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section
          id="features"
          className="mx-auto grid max-w-5xl scroll-mt-20 gap-4 px-6 py-20 sm:grid-cols-2"
        >
          {FEATURES.map((f) => (
            <article key={f.title} className="surface-card p-6">
              <f.icon className="size-5 text-[#2941e0]" />
              <h2 className="mt-3 font-display text-xl font-medium">{f.title}</h2>
              <p className="mt-1 text-base leading-6 text-[#3f3f46]">{f.body}</p>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}
