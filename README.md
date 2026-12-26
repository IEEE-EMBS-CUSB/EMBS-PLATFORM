# IEEE EMBS CUSB Platform

Operations, member recognition, event management, and portal system for the IEEE Engineering in Medicine and Biology Society (EMBS) Cairo University Student Branch (CUSB).

The platform is a database-backed Next.js 16 application running on PostgreSQL via Drizzle ORM. All chapter management (seasons, committee tracks, committees, roster memberships, live attendance check-ins, task and assignment delegation, grading, ledger overrides, member feedback, inquiries, statistics, monthly leaderboard publishing, and event campaigns) runs through the web UI without manual database edits.

> **Live production database notice**: The Neon PostgreSQL instance holds **real live chapter data** (`2026/2027` season onward). Never wipe, truncate, reset, or run `pnpm db:seed` against Neon. Point local development to Docker Postgres (`embs_portal`), keep tests on `embs_portal_test`, and treat all Neon schema changes as strictly forward-only migrations.

---

## Tech stack

- **Framework**: Next.js 16 (App Router, Turbopack, Server Actions, `src/proxy.ts`)
- **Database**: PostgreSQL (Neon serverless WebSocket Pool in production, Postgres.js for local Docker) with Drizzle ORM
- **UI**: Base UI (`@base-ui/react`), Lucide React, Tailwind CSS v4, Recharts (mobile-first down to 360px viewports)
- **Auth & security**: Whitelist-only email or phone number + scrypt password login, HMAC-SHA256 signed `HttpOnly` cookies, live DB session revocation, Postgres-backed brute-force rate limiting, HTTP security headers, origin-allowlisted public API CORS, and SQL-layer privacy filtering for hidden HR notes
- **Testing**: Vitest, React Testing Library, jsdom against an isolated local Postgres test database (`embs_portal_test`)

---

## Local development quick start

### Prerequisites

- Node.js 22+
- `pnpm`
- Docker & Docker Compose (for local PostgreSQL)

### 1. Start local Postgres, migrate, and seed demo data

```bash
pnpm install
pnpm db:local:setup
```

Point `.env.local` to `postgresql://postgres:postgrespassword@localhost:5432/embs_portal` for local development.

### 2. Start the development server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### 3. Production launch & database migrations

See [docs/PRODUCTION_LAUNCH_RUNBOOK.md](./docs/PRODUCTION_LAUNCH_RUNBOOK.md) for preserving a showcase DB locally (`scripts/copy-remote-to-local.sh`), migrating a fresh production DB (`pnpm db:migrate`), and initializing the real chapter season + committees + Master Admin (`pnpm db:bootstrap`).

> **Database migration authoring note**: Migrations `0013`–`0022` and `0025`–`0028` were authored manually, so `drizzle/meta/` contains partial snapshots. Author all new schema changes **manually** as forward-only additive SQL files in `drizzle/00XX_*.sql` and register them in `drizzle/meta/_journal.json`. **Do not** run `drizzle-kit generate` against the partial snapshot history.

---

## Demo seed accounts (local showcase only)

Local demo seed accounts (`pnpm db:seed`, blocked in production and on remote databases by default) use temporary password `EMBS2026!` on `/login` and require changing password on first login:

| Email | Role | Operational scope | Default landing |
| --- | --- | --- | --- |
| `master@cu.edu.eg` | `master_admin` | Full chapter (seasons, tracks, committees, roster whitelist) | `/hr` |
| `director@cu.edu.eg` | `director` | Track or chapter leadership (assignments, read-only ledger audit) | `/hr` |
| `hr.lead@cu.edu.eg` | `hr_admin` | Chapter operations (season settings, HR assignments, tasks, publishing) | `/hr` |
| `hr.member@cu.edu.eg` | `hr_member` | Committee-scoped HR (tracks AI and Machine Learning) | `/hr` |
| `salma.elsayed@cu.edu.eg` | `committee_head` | Head of AI and Machine Learning | `/hr` |
| `ziad.hany@cu.edu.eg` | `committee_head` | Head of Web Development | `/hr` |
| `omar.tarek@cu.edu.eg` | `member` | Active member (Robotics and Automation) | `/member` |
| `mariam.yassin@gmail.com` | `attendee` | Workshop attendee | `/attendee` |

---

## Verification commands

```bash
# Prepare isolated local test DB (embs_portal_test)
pnpm db:test:reset

# Run all automated unit, component, and Postgres integration tests
pnpm test

# Lint, typecheck, format check, and build
pnpm lint
pnpm typecheck
pnpm format:check
pnpm build
```

---

## Route map

- **Public & read-only API**:
  - Public home page and leaderboards are hosted on `https://embs.ieeecusb.org/` (`https://embs.ieeecusb.org/leaderboards`). Legacy `/leaderboards*` routes on this portal redirect there.
  - `/api/public/leaderboards`, `/api/public/leaderboards/committees/[slug]`, `/api/public/leaderboards/history`: Read-only published leaderboard endpoints with origin-allowlisted CORS.
  - `/api/public/contact`: Public contact inquiry submission endpoint.
  - `/api/public/events/[slug]/*`: Public event availability, registration, ticket management, and booking endpoints.
- **Public Events (`/e/*`)**:
  - `/e/[slug]`: Event landing page.
  - `/e/[slug]/register`: Public event registration form.
  - `/e/[slug]/sessions`, `/e/[slug]/sessions/[sessionId]`, `/e/[slug]/workshops`: Session and workshop browsing and slot booking.
  - `/e/[slug]/ticket/[id]`: Attendee QR ticket and booking management.
- **Authentication & check-in**:
  - `/`: Login-gated entry point redirecting unauthenticated users to `/login` and authenticated users to their role dashboard (`/hr`, `/member`, or `/attendee`).
  - `/login`: Whitelist-guarded credentials sign-in with mandatory first-login password setup.
  - `/access`: Context switcher for multi-hat accounts.
  - `/checkin`: QR deep-link check-in handler.
- **Operational portal (`/hr`)**:
  - `/hr`: Role-scoped operational overview.
  - `/hr/seasons`: Season lifecycle and scoring/operational settings.
  - `/hr/committees`: Committee tracks and committees.
  - `/hr/roster`: Whitelist management, CSV bulk import, role/committee assignment, and password resets.
  - `/hr/attendance`: Session creation, timed check-in windows, projector QR modal, and attendance sheets.
  - `/hr/tasks`: Assignment & task delegation (individual and group) and keyboard-first bulk grading.
  - `/hr/ledger`: Deterministic points ledger and manual adjustments.
  - `/hr/feedback`: Member recognitions, excused absences, official warnings, and hidden internal HR notes.
  - `/hr/publishing`: Monthly snapshot preview and immutable publish action.
  - `/hr/statistics`: Chapter, track, and committee analytics with season-wide hidden leaderboard view.
  - `/hr/inquiries`: Contact inquiry inbox and triage.
- **Events administration (`/events-admin`)**:
  - `/events-admin`: Event campaigns directory and creation.
  - `/events-admin/[slug]`: Campaign management (attendees, sessions, organizers, staff, statistics/audit, settings).
  - `/events-admin/[slug]/checkin`: Camera QR scanner for fast event & session check-in.
  - `/events-admin/[slug]/attendees/[id]`: Attendee detail and approval view.
- **Member portal (`/member`)**:
  - `/member`: Live monthly standing, engagement tier, and recent deliverables/feedback.
  - `/member/performance`: Score breakdown and monthly trend history.
  - `/member/attendance`: Attendance history and live 6-digit check-in card.
  - `/member/assignments`: Deliverable link submission and rubric grades.
  - `/member/tasks`: HR task checklist.
  - `/member/feedback`: Published recognitions, notes, and official warnings.
- **Attendee portal (`/attendee`)**:
  - `/attendee`: Workshop cohort dashboard.
  - `/attendee/performance`: Personal workshop score breakdown and history.
  - `/attendee/attendance`: Workshop attendance history and live 6-digit check-in card.
  - `/attendee/assignments`: Workshop deliverable submissions and grades.
  - `/attendee/tasks`: Workshop cohort HR tasks.
  - `/attendee/feedback`: Published workshop notices and feedback.

---

## Documentation

- [docs/PROJECT_INTENT.md](./docs/PROJECT_INTENT.md) — authoritative product invariants, schema, role hierarchy, and brand policy.
- [docs/EMBS-DESIGN-SPEC.md](./docs/EMBS-DESIGN-SPEC.md) — visual design specification.
- [docs/EVENTS_MODULE_SPEC.md](./docs/EVENTS_MODULE_SPEC.md) — Events Management module spec.
- [docs/EVENT_BRANDING_GUIDE.md](./docs/EVENT_BRANDING_GUIDE.md) — campaign image dimensions and safe zones.
- [docs/PRODUCTION_LAUNCH_RUNBOOK.md](./docs/PRODUCTION_LAUNCH_RUNBOOK.md) — production launch runbook.
- [docs/archive/](./docs/archive/) — completed one-off migration runbooks and historical RFCs.
