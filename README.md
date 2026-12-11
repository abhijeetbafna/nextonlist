<div align="center">

# NextOnList 📋

**Plan what's next. Track every small step.**

A modern, high-performance task management and productivity workspace designed for deep work, real-time planning, and habit consistency.

[![Website](https://img.shields.io/badge/Website-nextonlist.com-6366f1?style=for-the-badge&logo=google-chrome&logoColor=white)](https://nextonlist.com)
[![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite_6-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_v4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com)
[![Local-first](https://img.shields.io/badge/Local--first-IndexedDB-6366f1?style=for-the-badge)](docs/ARCHITECTURE.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

</div>

---

## 🌟 Overview

**NextOnList** bridges the gap between high-level project roadmaps and day-to-day execution. Instead of treating tasks as flat, disconnected to-do lists, NextOnList keeps parent goals, nested sub-tasks, emoji buckets, and daily habit streaks on one calm, responsive workspace.

---

## ✨ Key Features

| Feature | Description |
| :--- | :--- |
| 🌳 **Nested Sub-Tasks & Timelines** | Build deep hierarchical task structures with parent-child relationships and visual progress windows. |
| 🪣 **Emoji Project Buckets** | Categorize work into custom buckets with emoji identifiers (🏠 Home, 💼 Work, 🚀 Launch, 🎯 Goals). |
| 📋 **Interactive Kanban Board** | Smooth drag-and-drop workflow across **To Do**, **In Progress**, and **Done** with nested sub-task counters. |
| 🔥 **Habit Tracker & Streaks** | Track daily habits with an interactive 30-day grid, consistency percentages, and streak tracking. |
| 📅 **Multi-View Calendar** | Visualize tasks, start dates, and deadlines across month, week, and day time windows. |
| 📊 **Productivity Insights** | Real-time dashboard showing completion rates, priority mix (Urgent, High, Medium, Low), and weekly workload. |
| 🎨 **Personalization & Settings** | Persistent Dark/Light theme, 12-hour vs. 24-hour time format toggle, global timezone selection, and dynamic SVG avatar presets. |
| 🔒 **Cryptographic Identity** | Local secp256k1 identity unlocked by password, restored by a 24-word recovery phrase. No account server; the email is only a local label. |

---

## 🛠️ Tech Stack

* **Frontend Framework**: [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
* **Build Tool**: [Vite](https://vitejs.dev/)
* **Routing**: [TanStack Router](https://tanstack.com/router) (file-based type-safe routing)
* **Server State Management**: [TanStack Query](https://tanstack.com/query)
* **Styling & UI**: [Tailwind CSS v4](https://tailwindcss.com/), [Radix UI Primitives](https://www.radix-ui.com/), [Lucide React Icons](https://lucide.dev/)
* **Charts & Analytics**: [Recharts](https://recharts.org/)
* **Local-first Storage & Sync**: IndexedDB + [Automerge](https://automerge.org/) CRDT document, encrypted sync via public Nostr relays (see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)). No application-owned backend.
* **Identity**: secp256k1/Schnorr keypair derived from a BIP39 recovery phrase (see [`docs/SECURITY.md`](docs/SECURITY.md))

---

## 📂 Project Structure

```text
nextonlist/
├── src/
│   ├── components/       # Reusable UI components & dialogs (AppShell, Kanban, Habits, etc.)
│   ├── lib/              # Local data layer (api.ts), identity/, sync/ (Automerge+Nostr), utilities
│   ├── lib/identity/     # Cryptographic identity: phrase, vault, unlock/restore
│   ├── lib/sync/         # Automerge doc engine, Nostr transport, pairing, store
│   ├── routes/           # TanStack file-based routes (Dashboard, Board, Calendar, Tasks, Habits, Auth)
│   └── main.tsx          # Application entry point
├── public/               # Static assets & NextOnList favicon
├── supabase/             # Legacy Supabase schema (retained for data reference; app no longer uses it)
├── package.json
└── vite.config.ts
```

---

## 🚀 Getting Started

### Prerequisites

* [Node.js](https://nodejs.org/) (v18 or higher)
* [npm](https://www.npmjs.com/) or [bun](https://bun.sh/)

### 1. Clone the repository

```bash
git clone https://github.com/abhijeetbafna/nextonlist.git
cd nextonlist
```

### 2. Install dependencies

```bash
npm install
# or
bun install
```

### 3. Configure environment variables

None required — NextOnList is local-first with no backend and no secrets to configure
(see `.env.example`). Create an account in the app; you'll get a 24-word recovery phrase
to save for restoring on other devices.

### 4. Run the development server

```bash
npm run dev
# or
npm run start
```

Open [http://localhost:8080](http://localhost:8080) (or the port displayed in your terminal) in your browser.

---

## 🏗️ Production Build

To build the application for production:

```bash
npm run build
```

To preview the production build locally:

```bash
npm run preview
```

---

## ✅ Development Checks

```bash
npm run lint        # ESLint + Prettier (0 errors expected)
npm run typecheck   # tsc --noEmit
npm test            # Vitest unit tests (src/lib/*.test.ts)
npm audit           # dependency vulnerabilities (CI gates on high+)
```

## 🔐 Security & Quality Audits (2026-12-11)

A security review, NIST CSF 2.0 maturity assessment, and quality-playbook run were
applied to this repo. Reports: [`docs/security-review-2026-12-11.md`](docs/security-review-2026-12-11.md),
[`docs/nist-csf-maturity-assessment-2026-12-11.md`](docs/nist-csf-maturity-assessment-2026-12-11.md),
and [`quality/`](quality/).

The app has since been migrated to a local-first architecture (see
[`docs/MIGRATION.md`](docs/MIGRATION.md)): Supabase Auth/DB/client and all environment
variables were removed, so the earlier Supabase-side follow-ups (migration push, dashboard
password policy, probe-account purge in Supabase) no longer apply to the running app. The
one remaining item is deciding on purging the old tracked `.env` from git history.

---

## ⚖️ Legal & Compliance

- [Privacy Policy](https://nextonlist.com/privacy) · [Terms of Service](https://nextonlist.com/terms) ·
  [Security](https://nextonlist.com/security) · [Accessibility](https://nextonlist.com/accessibility) ·
  [Licenses](https://nextonlist.com/licenses) (pages also linked in the site footer)
- Compliance register & processing inventory: [`docs/legal/COMPLIANCE.md`](docs/legal/COMPLIANCE.md)
- Security reporting: see [`SECURITY.md`](SECURITY.md)

## 📜 License

Distributed under the **MIT License**. See `LICENSE` for more information.

<div align="center">
  <sub>Built with ❤️ for focused, intentional productivity on <strong>NextOnList</strong>.</sub>
</div>
