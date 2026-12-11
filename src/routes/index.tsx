import { useEffect } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CalendarDays, LayoutDashboard, ListTree, Repeat } from "lucide-react";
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

  useEffect(() => {
    if (currentUser()) navigate({ to: "/dashboard", replace: true });
  }, [navigate]);

  return (
    <div className="min-h-screen bg-white text-[#000000]">
      {/* Fellow top-nav: pure white, ink text — anchored regardless of hero */}
      <header className="sticky top-0 z-40 grid h-14 grid-cols-[auto_1fr_auto] items-center bg-white px-6 text-[#000000] shadow-[0_1px_0_0_#d4d4d8]">
        <span className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-[#2941e0] text-white shadow-sm">
            <NextOnListLogo className="size-4.5" />
          </span>
          <span className="font-display text-[17px] font-semibold tracking-tight">NextOnList</span>
        </span>
        <nav className="hidden items-center justify-center text-sm md:flex" aria-label="Primary">
          <a href="#features" className="px-2.5 py-2 text-[#000000] hover:text-[#2941e0]">
            Features
          </a>
          <a href="#how-it-works" className="px-2.5 py-2 text-[#000000] hover:text-[#2941e0]">
            How it works
          </a>
          <a
            href="https://github.com/abhijeetbafna/nextonlist"
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-2 text-[#000000] hover:text-[#2941e0]"
          >
            Open source
          </a>
        </nav>
        <div className="flex items-center gap-1.5">
          <Button
            asChild
            variant="ghost"
            className="cursor-pointer px-3 text-[#000000] hover:bg-[#eff6ff] hover:text-[#2941e0]"
          >
            <Link to="/auth">Sign in</Link>
          </Button>
          <Button
            asChild
            className="h-9 cursor-pointer bg-[#2941e0] px-4 text-white hover:bg-[#1e33b3]"
          >
            <Link to="/auth">Get started free</Link>
          </Button>
        </div>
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
