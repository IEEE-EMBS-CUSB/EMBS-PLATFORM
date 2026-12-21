# Project Intent: IEEE EMBS CUSB Platform

Authoritative record of the product architecture, operational workflows, data layer, security model, and visual identity for the IEEE EMBS Cairo University Student Branch (CUSB) platform.

---

## 1. Product Purpose and Operational Invariants

The platform is a database-backed management, recognition, and portal system for IEEE EMBS CUSB. It unifies member tracking, committee deliverables, attendance logging, and monthly leaderboards into a single database-driven application with six non-negotiable operational invariants:

1. **Live production data safety (forward-only schema evolution)**:
   - The Neon PostgreSQL database holds **real live chapter data** starting with the `2026/2027` season (real members, emails, phone numbers, credentials, attendance, tasks, and scores).
   - Never wipe, truncate, reset, or run `pnpm db:seed` against Neon or any remote database.
   - All database migrations must be forward-only (additive/nullable columns and indexes; expand -> migrate -> contract). Never drop columns/tables or destructively rewrite live user records.
   - Automated tests (`pnpm test`) run exclusively against local Docker Postgres (`embs_portal_test`), and local manual testing uses local Docker Postgres (`embs_portal`).
2. **HR-first, zero direct database editing**:
   - All chapter administration (seasons, committees, scoring rubrics, roster memberships, sessions, attendance, tasks, grading, point overrides, member feedback, statistics, and monthly leaderboard publishing) is controllable through the `/hr` web UI.
   - No developer intervention or raw SQL scripts are required for standard operations.
3. **Multi-season scoping**:
   - Every operational database record is foreign-keyed to a `season_id`.
   - Archived seasons are read-only while archived; the active season cannot be archived directly (seasons transition to archived only when another season is activated, preventing a zero-active-season state). `master_admin` can re-activate an archived season, atomically archiving the previously active season while published `monthly_snapshots` remain permanently frozen.
4. **Whitelist-only authentication**:
   - Access is strictly guarded by active presence in `roster_memberships` for the active season.
   - There are no public sign-ups or self-registrations.
   - Authentication uses email address or E.164 phone number plus password (stored on `persons` with scrypt hashing and enforced password changes on first login), eliminating reliance on external email delivery services.
5. **Data-layer privacy**:
   - Hidden HR notes (`is_published === false`, `category === "internal_note"`) are filtered at the database query layer and are never returned to members, attendees, committee heads, or the subject person across any of their hats.
   - Official Warnings (`category === "warning"`, `is_published === true`) are delivered directly to the warned member's portal alongside Public Recognitions, Excused Absences, and General Notes.
   - Feedback entries may optionally carry a signed `points_delta` bonus/deduction (default `0`, capped by `seasons.settings_json.feedback`), which posts atomically to `score_ledger`.
6. **Deterministic score derivation**:
   - Member scores flow through `score_ledger` and are derived deterministically.
   - Published monthly rankings are permanently frozen into immutable records in `monthly_snapshots`.

---

## 2. Database Architecture (PostgreSQL + Drizzle ORM)

Persistence runs on PostgreSQL via Drizzle ORM, defined in [`src/db/schema.ts`](../src/db/schema.ts) and [`src/db/schema/events.ts`](../src/db/schema/events.ts).

### Core HR & Portal Tables

1. **`seasons`**: Master season record (`id`, `name`, `status: draft | active | archived`, `startDate`, `endDate`, `settingsJson`, timestamps). Grading defaults, attendance scoring, task completion modes, and feedback bonus/deduction caps live in `settingsJson`.
2. **`committee_tracks`**: Season-scoped editable committee tracks (`id`, `seasonId`, `name`, `slug`, `description`, `sortOrder`, `createdAt`).
3. **`committees`**: Season-scoped committees (`id`, `seasonId`, `trackId` [nullable], `name`, `slug`, `category: technical | non_technical`, `isActive`, `createdAt`).
4. **`persons`**: Cross-season human identity and authentication credentials (`id`, `email` [unique normalized lowercase], `phoneNumber` [nullable unique normalized E.164], `fullName`, `passwordHash`, `mustChangePassword`, `passwordChangedAt`, `isActive`, timestamps).
5. **`roster_memberships`**: Season-scoped role hats (`id`, `seasonId`, `personId`, `committeeId` [nullable home committee], `trackedCommitteeId` [nullable legacy HR tracking FK], `managedTrackId` [nullable director track FK], `role: master_admin | director | hr_admin | hr_member | committee_head | member | attendee`, `isActive`, `createdAt`). Partial unique indexes per role class prevent duplicate hats.
6. **`hr_member_tracked_committees`**: Many-to-many join table scoping an `hr_member` membership to one or more tracked committees within a season (`id`, `seasonId`, `membershipId`, `committeeId`, `createdAt`).
7. **`branch_sessions`**: Meetings, workshops, and events (`id`, `seasonId`, `committeeId` [nullable = branch-wide], `title`, `startsAt`, `checkinStartsAt`, `checkinEndsAt`, `punctualityStartsAt`, `checkinCode` [6-digit numeric code], `checkinOpen`, `punctualityCutoffMinutes`, `basePoints`, `punctualityBonus`, `sessionMode: offline | online`, `slideDeckUrl`, `webConferencingUrl`, `locationUrl`, `locationAddress`, `createdAt`).
8. **`branch_session_instructors`**: Instructors assigned to a session (`id`, `seasonId`, `sessionId`, `membershipId`, `createdAt`).
9. **`attendance_records`**: Session attendance records (`id`, `sessionId`, `membershipId`, `checkedInAt`, `statusUpdatedAt`, `status: present | excused | absent`, `isPunctual`, `overrideReason`). Unique on `(sessionId, membershipId)`. Attendance points are stored exclusively in `score_ledger` (`source_type = 'attendance'`, `source_id = attendance_records.id`); the legacy `points_awarded` column is deprecated (`DEFAULT 0`) and retained only for forward-only live DB compatibility.
10. **`tasks`**: Assigned committee or branch work items (`id`, `seasonId`, `committeeId` [nullable = branch-wide], `title`, `description`, `dueAt`, `maxPoints`, `workType: assignment | task`, `completionMode: self_report | hr_only`, `targetType: specific_person | group` [nullable, `CHECK`-constrained], `targetGroup: everyone | all_heads | all_members | all_hr_members | committee_all | committee_heads | committee_members` [nullable, `CHECK`-constrained], `createdBy`, `createdAt`).
11. **`task_submissions`**: Member deliverables and grades (`id`, `taskId`, `membershipId`, `effortScore: 0-5`, `qualityScore: 0-5`, `timelinessScore: 0-5`, `totalPoints`, `submissionText`, `submissionUrl`, `submittedAt`, `notes`, `gradedBy`, `gradedAt`, `createdAt`). Unique on `(taskId, membershipId)`.
12. **`score_ledger`**: Single deterministic source of truth for member points (`id`, `seasonId`, `membershipId`, `month: YYYY-MM`, `sourceType: attendance | task | assignment | event | manual_override`, `sourceId`, `postingScope: committee | open`, `committeeId` [nullable for open postings], `points: integer signed`, `reason`, `createdBy`, `createdAt`). Partial unique index on `(membershipId, sourceType, sourceId) WHERE sourceId IS NOT NULL` prevents double-counting on edits.
13. **`monthly_snapshots`**: Immutable historical leaderboards (`id`, `seasonId`, `month: YYYY-MM`, `status: draft | published`, `publishedAt`, `publishedBy`, `snapshotJson`, `createdAt`).
14. **`hr_feedback`**: Performance notes, recognitions, excused absences, and warnings (`id`, `seasonId`, `membershipId`, `content`, `category: recognition | excused_absence | warning | other | internal_note`, `pointsDelta`, `isPublished`, `isWarning`, `createdBy`, `createdAt`).
15. **`events`**: Season-scoped chapter/committee events logged by HR (`id`, `seasonId`, `committeeId`, `title`, `description`, `eventDate`, `points`, `createdBy`, `createdAt`).
16. **`auth_rate_limits`**: PostgreSQL-backed rate limiting table (`key`, `attempts`, `windowStartedAt`, `lockedUntil`) used for login, session check-in, and public event endpoints.

### Events Management Module Tables (`src/db/schema/events.ts`)

17. **`campaigns`**, **`campaign_sessions`**, **`universities`**, **`faculties`**, **`event_registrations`**, **`event_bookings`**, **`event_staff`**, **`event_organizers`**, and **`event_audit_logs`** (with enums `campaign_status` and `event_staff_role`). Public attendees live in `event_registrations`, isolated from internal `persons` and `roster_memberships`.

### Deprecated Legacy Tables (Retained for Forward-Only Compatibility)

- **`scoring_rubrics`** (including `leaders_only`), **`member_activities`**, and **`seasonal_evaluations`** are unused legacy tables left in Postgres to preserve the forward-only live database invariant. No application workflow reads or writes them. (Custom signed session cookies are used instead of Better-Auth tables.)

---

## 3. Role Hierarchy & Operational Boundaries

The platform enforces a 7-tier role model implemented in [`src/lib/permissions.ts`](../src/lib/permissions.ts):

| Role | Operational Scope | Key Permissions |
| --- | --- | --- |
| **`master_admin`** | Full Chapter | Exclusive control over season lifecycle, adding/removing committees, roster whitelist management (add/remove), assigning all roles, and global task/assignment creation. |
| **`director`** | Track or Chapter Leadership | Supervises managed track (or chapter if executive). Delegates **Assignments** to Committee Heads, HR Admin, and Members (does not grade HR tasks). Views track-scoped Points Ledger in **read-only** audit mode; logs feedback/warnings without point edits. |
| **`hr_admin`** | Chapter Operations | Configures active season scoring & operational settings (`/hr/seasons`), assigns HR members to committees, assigns **Assignments** to HR committee (`hr_member`) and **Tasks** to everyone (including heads-only), manages attendance, points ledger, feedback/warnings, and publishes monthly leaderboards. |
| **`hr_member`** | Committee-Scoped HR | Embedded within a tracked committee (`trackedCommitteeId`). Manages attendance sessions & per-session attendance sheets, creates/verifies committee HR tasks (`self_report` or `hr_only`), manages committee ledger overrides, and logs feedback, official warnings, and hidden HR notes for their tracked committee. |
| **`committee_head`** | Single Committee | Creates committee sessions with auto-closing check-in windows and attendance sheets, delegates and grades committee member **Assignments**, awards committee bonuses, and submits member-visible feedback. Receives assignments from Director. |
| **`member`** | Member Portal | Accesses personal dashboard (`/member`), tracks real-time points from `score_ledger`, views meeting attendance streaks, submits deliverables, and checks in to live sessions via 6-digit codes. |
| **`attendee`** | Attendee Portal | Accesses workshop/track dashboard (`/attendee`), tracking session attendance and assignments without exposure to internal member rankings or HR notes. |

---

## 4. Implemented Operational Workflows

### Roster Management (`/hr/roster`)
- **Master Admin Exclusive**: Only `master_admin` can add new members to the active roster or remove existing memberships.
- **Role Assignment**: `master_admin` assigns roles (`director`, `hr_admin`, `committee_head`, etc.) and attaches members to committees.
- **Password Reset**: Master can issue password resets that enforce a change upon subsequent login.

### Committee Management (`/hr/committees`)
- **Master Admin Exclusive**: Only `master_admin` can create new committees or delete committees for the active season.
- **Metadata**: Committees belong to technical or non-technical tracks with slug-based routing for committee leaderboards.

### Task Assignment Engine (`/hr/tasks`)
- **Individual Targeting**: Assign a specific deliverable to an individual member.
- **Group Broadcast**: Assign tasks to pre-defined groups:
  - `everyone`: Broadcast to all active chapter members.
  - `all_heads`: Broadcast to all committee heads across the chapter.
  - `all_members`: Broadcast to all regular members across the chapter.
  - `all_hr_members`: Broadcast to all active HR committee members.
  - `committee_all`: Broadcast to everyone in a selected committee (heads + members).
  - `committee_heads`: Broadcast to heads of a selected committee.
  - `committee_members`: Broadcast to members of a selected committee.
- **Automated Join**: When a group task is created, matching membership records are resolved from `roster_memberships` and bulk-inserted into `task_submissions`. Tasks immediately appear in `/member/tasks` for all recipients.

### Live Session Check-In & Attendance (`/hr/attendance` & `/member/attendance`)
- **Session Creation**: Committee heads (scoped to their committee) and HR admins (branch-wide or committee-specific) create sessions with defined dates, base points (default 10), and punctuality bonuses (default 5).
- **Time-Bounded Window**: Creators set a check-in validity window (e.g., 15, 30, 45, 60, or 120 minutes) and a punctuality cutoff.
- **6-Digit Nonce & QR Code**: Opening check-in generates a persistent 6-digit numeric code with `checkinStartsAt` and `checkinEndsAt`. A high-contrast projector modal displays both QR and numeric codes.
- **Member Self-Check-in**: Members enter the code via the `LiveCheckinCard` on `/member/attendance`. The action verifies active season, committee authorization, duplicate prevention, and window expiration. On success, attendance is recorded and points are posted directly to `score_ledger`.

### Leaderboard Publishing (`/hr/publishing` & Public API)
- **Monthly Aggregation**: Per-committee ranks are computed deterministically from `score_ledger` entries for the specified month (members and HR members only; HR members appear exclusively on the Human Resources board).
- **Snapshot Freezing**: Clicking "Publish Month" stores the per-committee rankings in `monthly_snapshots`. Once frozen, rankings never shift even if past data is reviewed.
- **Public Showcase**: The public home page and leaderboards are hosted on `https://embs.ieeecusb.org/` (`https://embs.ieeecusb.org/leaderboards`), powered by this portal's read-only `/api/public/leaderboards/*` endpoints. Legacy `/leaderboards*` paths on the portal redirect to `https://embs.ieeecusb.org/leaderboards`.

---

## 5. Portal Navigation and Route Isolation

Access is enforced server-side via `src/proxy.ts` and portal layout guards:

- `/`: Login-gated entry point that redirects unauthenticated visitors to `/login` and authenticated users to their role dashboard (`/hr`, `/member`, or `/attendee`).
- `/login`: Unified credentials authentication with automated landing destination resolution (`/hr`, `/member`, or `/attendee` based on role).
- `/hr/*`: Accessible to operational roles (`master_admin`, `director`, `hr_admin`, `hr_member`, `committee_head`). Sub-navigation tabs are filtered by role permissions.
- `/member/*`: Accessible to all active roster members. Includes performance metrics, attendance log with live check-in, task deliverables, and published feedback. Member navigation badges (`getMemberNavNotifications`) are strictly scoped to the currently active pinned `membershipId` (strict per-committee context separation), so switching contexts hides due assignments/tasks, live committee check-ins, and feedback belonging to a person's other hats until they switch back.
- `/attendee/*`: Accessible to attendees. Isolated from member ranking ladders, points, and HR notes.
- `/leaderboards/*`: Redirects to `https://embs.ieeecusb.org/leaderboards`. Portal logo/home links point to `https://embs.ieeecusb.org/`.

---

## 6. Visual Identity & Brand Discipline

- **Color Palette**: Solid IEEE EMBS CUSB palette:
  - Primary Purple: `#772583`
  - Deep Purple: `#5a1b63`
  - Soft Lavender: `#f5edf7`
  - Deep Navy: `#002855`
  - IEEE Blue: `#00629b`
  - EMBS Green: `#78be20`
  - Dark Green: `#1e6b0a`
  - CUBES Gold: `#ffc627`
- **Discipline**: Solid fills, clean geometric cards, and high-contrast typography. No CSS gradients or decorative ECG waveforms.
- **Header Geometry**: Solid `#772583` header bar with flush-left white `EmbsMark` (`h-9`) from `public/ieee-embs-logo.png`.
- **Mobile-First Responsiveness**: All portals, cards, filter controls, and modal dialogs must remain usable without horizontal clipping down to `360px` mobile viewports (`min-w-0` on grid/flex containers holding truncated text or `<select>` elements, stacked full-width `<select>` inputs in narrow cards, and `max-h-[90vh] overflow-y-auto` on dialogs).
- **Component Architecture**: Built on Next.js 16 and `@base-ui/react` with `buttonVariants` and `render` props (no `asChild`).
