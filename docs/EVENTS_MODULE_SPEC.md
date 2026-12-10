# Events Module Specification: IEEE EMBS CUSB Platform

Authoritative source of truth for the Generalized Multi-Event Management Module inside `EMBS-PLATFORM` (`portal.embs.ieeecusb.org`), complementing [`docs/PROJECT_INTENT.md`](./PROJECT_INTENT.md).

---

## 1. Purpose & Non-Negotiable Invariants

This module generalizes our single-event CUBES registration, session booking, approval, check-in, and catering workflow into a multi-event, multi-season workspace inside `EMBS-PLATFORM`.

1. **Live production data safety (forward-only schema evolution)**
   - All Drizzle migrations are strictly forward-only and additive (`drizzle/0021_event_management.sql` onward). Never wipe, truncate, reset, or seed Neon.
   - Automated tests (`pnpm test`) run exclusively against local Docker Postgres (`embs_portal_test`).
2. **Strict isolation from HR & Member/Attendee flows**
   - Do **not** modify `roster_memberships`, `score_ledger`, or existing `/hr`, `/member`, and `/attendee` hat-switching flows (`switchActiveContextAction`).
   - Do **not** add event organizer roles to `roster_memberships`.
   - The existing HR-logged `events` table (`season_id`, `committee_id`, `points`) remains untouched; the new multi-event workspace uses `campaigns` and `event_*` / `campaign_*` tables.
3. **Preserve whitelist-only authentication**
   - Public event registrants (`event_registrations`) and external volunteers (`event_organizers` with `person_id IS NULL`) never create `persons` accounts or write to `roster_memberships`.
4. **Preserve HR's zero-SMTP dependency**
   - A standalone `src/lib/mailer.ts` (Nodemailer SMTP, strictly no-op when `TESTING="true"`) is used exclusively by the Events module.
5. **Decoupled from the marketing site (`embs.ieeecusb.org`)**
   - Editorial mini-sites (agenda, speakers, sponsors, past-event galleries/recaps) live on `embs.ieeecusb.org` (Sanity CMS).
   - `portal.embs.ieeecusb.org` acts strictly as the operational engine: focused public forms (`/e/[slug]/register`, `/e/[slug]/sessions/[sessionId]`, fallback `/e/[slug]/sessions`), a read-only CORS availability feed (`GET /api/public/events/[slug]/availability`), and the authenticated staff workspace (`/events-admin/*`).
6. **Timezone & Brand Discipline**
   - All campaign dates, deadlines, session start times, slot grids, and email timestamps are formatted and interpreted in `Africa/Cairo`.
   - Public `/e/[slug]/*` pages and `/events-admin/*` pages retain the solid `#772583` IEEE EMBS header bar with flush-left reverse-white `EmbsMark` (`h-9`), zero CSS gradients, and mobile-first layouts down to `360px` width.

---

## 2. Season Scoping, Cloning & Lifecycle

### Campaign Status (`campaign_status` enum)
- **`draft`**: Hidden from public routes (`/e/[slug]/*` and `/api/public/events/[slug]/availability` return `404`). Editable by `master_admin` and assigned `lead`.
- **`published`**: Publicly accessible according to `isRegistrationOpen`, `isBookingOpen`, `registrationDeadline`, and `maxRegistrations`.
- **`archived`**: Permanently read-only in `/events-admin` and closed publicly. Only `master_admin` can archive or unarchive a campaign.

### Multi-Season Scoping & Season Cloning
- Every campaign carries a nullable `season_id` FK (`references(() => seasons.id, { onDelete: "set null" })`), defaulting to the active season when created.
- **Season Cloning (`cloneSeasonAsActor`)**: When `master_admin` clones a season into a new draft season, all campaigns belonging to the source season are automatically copied into the new season as **`draft`** templates:
  - `status` = `"draft"`, `isRegistrationOpen` = `false`, `isBookingOpen` = `false`.
  - Copies `title`, `description`, `maxRegistrations`, `maxSessionsPerAttendee`, feature toggles, `brandingJson`, `customFieldsJson`, and `campaign_sessions` templates.
  - Generates a collision-free `slug` (e.g., `<base-slug>-<season-slug>`, deduplicated with numeric suffix if needed).
  - Records `clonedFromCampaignId` pointing to the source campaign and writes a `campaign.cloned` entry to `event_audit_logs`.
  - Does **not** copy `event_registrations`, `event_bookings`, `event_organizers`, or `event_staff` so each season's edition starts clean.
- **Historical Season Filtering (`/events-admin`)**: The Events Workspace landing page provides a **Season Filter** (`Active Season` [default], `All Seasons`, or any specific previous season) so `master_admin` and staff assigned to prior campaigns can view and audit previous seasons' events and statistics.

---

## 3. Permissions, Workspaces & Staff Delegation

### Roles (`event_staff` table)
Keyed directly to `persons.id` (checked independently of the user's currently active HR/Member hat in `ContextSwitcher`):

| Role | Scope | Capabilities |
| --- | --- | --- |
| **`master_admin`** (active season) | Global across all campaigns & seasons | Create/archive/unarchive campaigns, clone seasons (copies campaigns as drafts), assign/remove `lead` / `approver` / `checkin`, full campaign management & audit access. |
| **`lead`** | Assigned campaign | Edit campaign settings, toggles, branding, custom fields, and sessions CRUD; approve/reject/resend registrations; cancel bookings; confirm arrival & session attendance; mark/reset catering; import/manage organizers; view campaign statistics & audit log; assign/remove `approver` and `checkin` (cannot assign/remove `lead` or archive campaign). |
| **`approver`** | Assigned campaign | Inspect uploads & verify `requiresReview` custom fields; approve/reject/resend registrations; cancel bookings; confirm arrival & session attendance; mark/reset catering; view campaign statistics. |
| **`checkin`** | Assigned campaign | Scan QR codes (`/events-admin/[slug]/attendees/[id]`), confirm arrival & session attendance, mark/reset catering for attendees and organizers. |

### Navigation & Auth Rules
- **Top-level Workspace Link**: Add an **Events** link (`/events-admin`) in the solid `#772583` top header bar (next to **Leaderboard**) and in the mobile drawer across `HrShell`, `PortalShell`, and `EventsShell`. Visible **only** to active-season `master_admin` and users with at least one `event_staff` assignment (`persons.isActive === true`).
- **QR Deep-Link Preservation (`src/proxy.ts`)**: Protect `/events-admin/:path*`. Unauthenticated visits (including scanned QR codes pointing to `/events-admin/[slug]/attendees/[id]`) redirect to `/login?next=<fullPath>` and land directly on the target page after authentication.
- **Reusable `<PersonPicker />`**: Searchable picker backed by active-season non-attendee chapter members (`master_admin`, `director`, `hr_admin`, `hr_member`, `committee_head`, `member` where `persons.isActive === true` and `roster_memberships.isActive === true`). Used both for assigning `event_staff` and optionally linking chapter members in `event_organizers`.

---

## 4. Database Schema (`src/db/schema/events.ts`)

Re-exported from `src/db/schema.ts`. Strictly forward-only additive migration (`drizzle/0021_event_management.sql`).

### 4.1 `campaigns`
- `id` (`uuid` PK)
- `seasonId` (`uuid` nullable FK -> `seasons.id`, `onDelete: "set null"`)
- `clonedFromCampaignId` (`uuid` nullable self-FK -> `campaigns.id`, `onDelete: "set null"`)
- `slug` (`text` unique, lowercase URL-safe)
- `title` (`text` not null)
- `description` (`text` nullable)
- `status` (`campaign_status` not null default `"draft"`)
- `startsAt` (`timestamptz` nullable), `endsAt` (`timestamptz` nullable), `registrationDeadline` (`timestamptz` nullable)
- `isRegistrationOpen` (`boolean` default `false`), `isBookingOpen` (`boolean` default `false`)
- `maxRegistrations` (`integer` nullable = unlimited)
- `maxSessionsPerAttendee` (`integer` nullable = unlimited)
- **Feature toggles**: `requiresNationalId` (bool), `requiresPayment` (bool), `requiresApproval` (bool), `hasSessions` (bool), `hasCatering` (bool).
- **JSONB configs**:
  - `brandingJson`: `{ headerImageUrl?, logoUrl?, accentColor?, websiteUrl?, fees?: { amount, currency, vodafoneCash?, instaPay?, telda?, instructions? }, categoryBookingCaps?: Record<string, number> }`
  - `customFieldsJson`: array of `{ key, label, type: "text" | "textarea" | "select" | "checkbox" | "image" | "pdf", options?, required?, validator?: "url" | "email" | "eg_phone" | "eg_national_id" | "numeric" | "regex", pattern?, requiresReview? }`
- **Accountability**: `createdBy` (nullable FK -> `persons.id`), `updatedBy` (nullable FK -> `persons.id`), `archivedAt` (`timestamptz`), `archivedBy` (nullable FK -> `persons.id`), `createdAt`, `updatedAt`.

### 4.2 `campaign_sessions` (Unified Workshops / Sessions)
- `id` (`uuid` PK), `campaignId` (`uuid` FK -> `campaigns.id`, cascade)
- `name` (`text` not null), `category` (`text` not null default `"Workshop"` — free-text/tag e.g. `"Workshop"`, `"CV Review"`, `"Mock Interview"`, `"Panel"`)
- `date` (`timestamptz` not null), `durationMinutes` (`integer` not null default `0`), `description` (`text` nullable)
- `bookingLimit` (`integer` not null default `0`)
- `slotDurationMinutes` (`integer` not null default `0`; `0` = plain capacity session, `> 0` e.g. `15` = time-slot grid session)
- `parallelCapacity` (`integer` not null default `1`)
- `isShown` (`boolean` not null default `true`)
- `createdBy` (nullable FK -> `persons.id`), `createdAt`, `updatedAt`.
- Capacity rule: when `slotDurationMinutes > 0`, effective total capacity = `floor(durationMinutes / slotDurationMinutes) * parallelCapacity`.

### 4.3 `universities` & `faculties`
- `id` (`serial` PK), `name` (`text` unique not null).
- Seeded idempotently in `0021_event_management.sql` with 43 Egyptian universities and 21 faculties from the CUBES catalog.
- `"Other"` sentinel handling: frontend offers `"Other"` (sentinel value `"other"` / `0`) which resolves server-side to an upserted `"Other"` row while storing the user's required custom text in `otherUniversityName` / `otherFacultyName`.

### 4.4 `event_registrations`
- `id` (`uuid` PK), `campaignId` (`uuid` FK -> `campaigns.id`, cascade)
- **Always-mandatory attendee fields**: `name` (not null), `email` (not null, stored trimmed/lowercased), `phone` (not null, E.164/EG validated), `isMale` (`boolean` not null), `universityId` (`integer` not null FK -> `universities.id`), `facultyId` (`integer` not null FK -> `faculties.id`), `major` (`text` not null).
- Conditional/custom fields: `nationalId` (nullable text; required when `campaign.requiresNationalId`), `otherUniversityName` (nullable text), `otherFacultyName` (nullable text), `nationalIdImg` (nullable Cloudinary URL), `paymentImg` (nullable Cloudinary URL), `customAnswersJson` (`jsonb` default `{}`), `fieldVerificationsJson` (`jsonb` default `{}`: `key -> { verified: boolean, by: string, byName: string, at: string }`).
- **Lifecycle & Actor Attribution**:
  - `approvedAt` (`timestamptz`), `approvedBy` (nullable FK -> `persons.id`)
  - `confirmedAt` (`timestamptz`), `confirmedBy` (nullable FK -> `persons.id`)
  - `cateringReceivedAt` (`timestamptz`), `cateringReceivedBy` (nullable FK -> `persons.id`)
  - `createdAt` (`timestamptz` default now).
- **Uniqueness Indexes**:
  - Partial unique index on `(campaignId, nationalId)` where `nationalId IS NOT NULL`.
  - Unique index on `(campaignId, lower(email))`.

### 4.5 `event_bookings`
- `id` (`uuid` PK), `registrationId` (`uuid` FK -> `event_registrations.id`, cascade), `sessionId` (`uuid` FK -> `campaign_sessions.id`, cascade)
- `slotStart` (`timestamptz` nullable — required when `session.slotDurationMinutes > 0`)
- `confirmedAt` (`timestamptz` nullable), `confirmedBy` (nullable FK -> `persons.id`)
- `createdAt` (`timestamptz` default now).
- Unique index on `(registrationId, sessionId)` (prevents duplicate booking of the same session).

### 4.6 `event_staff`
- `id` (`uuid` PK), `campaignId` (`uuid` FK -> `campaigns.id`, cascade), `personId` (`uuid` FK -> `persons.id`, cascade)
- `role` (`event_staff_role` not null: `"lead" | "approver" | "checkin"`)
- `assignedBy` (nullable FK -> `persons.id`), `createdAt`.
- Unique index on `(campaignId, personId)`.

### 4.7 `event_organizers`
- `id` (`uuid` PK), `campaignId` (`uuid` FK -> `campaigns.id`, cascade), `personId` (nullable `uuid` FK -> `persons.id`, `onDelete: "set null"`)
- `name` (`text` not null), `position` (`text` not null default `"Member"`), `nationalId` (nullable raw `text`), `university` (`text` not null default `""`), `major` (`text` not null default `""`)
- `cateringReceivedAt` (`timestamptz` nullable), `cateringReceivedBy` (nullable FK -> `persons.id`)
- `createdBy` (nullable FK -> `persons.id`), `createdAt`.

### 4.8 `event_audit_logs` (Action Accountability & Forensic Trackability)
Append-only audit ledger preserving full accountability — including actions on records that are later deleted (e.g., rejected registrations, cancelled bookings, removed organizers/staff):
- `id` (`uuid` PK)
- `campaignId` (`uuid` FK -> `campaigns.id`, cascade)
- `actorPersonId` (nullable `uuid` FK -> `persons.id`, `onDelete: "set null"`)
- `action` (`text` not null):
  - Campaign: `campaign.created`, `campaign.updated`, `campaign.status_changed`, `campaign.cloned`
  - Registration: `registration.approved`, `registration.auto_approved`, `registration.rejected`, `registration.qr_resent`, `registration.field_verified`, `registration.checked_in`, `registration.catering_marked`, `registration.catering_reset`
  - Booking: `booking.confirmed`, `booking.cancelled`
  - Session: `session.created`, `session.updated`, `session.deleted`
  - Organizer: `organizer.added`, `organizer.imported`, `organizer.deleted`, `organizer.catering_marked`, `organizer.catering_reset`
  - Staff: `staff.assigned`, `staff.role_updated`, `staff.removed`
- `targetType` (`text` not null: `campaign | registration | booking | session | organizer | staff`)
- `targetId` (`text` not null — stringified UUID so deleted targets remain traceable)
- `targetLabel` (`text` nullable — human-readable snapshot e.g. attendee name/email or session name)
- `metadataJson` (`jsonb` not null default `{}` — e.g. rejection reason, email/nationalId masked or snapshot, old/new role, imported count, slot start, verified field key)
- `createdAt` (`timestamptz` default now).
- Indexes on `(campaignId, createdAt DESC)`, `(campaignId, action)`, and `(actorPersonId)`.

---

## 5. Event Statistics & Action Accountability

### Campaign Statistics (Live Computed Analytics)
Available in the **Statistics** tab of `/events-admin/[slug]` (and rolled up across campaigns on `/events-admin` per selected season):
1. **Registration Funnel**: Total Registered, Pending Review, Approved (Approval Rate %), Rejected (from `event_audit_logs` `registration.rejected`), Checked In (Show-Up Rate = Checked In / Approved %), Catering Collected (Attendees + Organizers separately).
2. **Registration Velocity**: Daily registration counts (Cairo dates) rendered as a clean chart (`recharts`, already installed).
3. **Demographics Breakdown**: Gender split (Male / Female), Top Universities (grouping `"Other"` custom names), Top Faculties, Top Majors.
4. **Session Occupancy & Attendance**: Per-session and per-category Booked / Capacity (Fill Rate %) and Attended / Booked (Session Show-Up Rate %), plus slot-level utilization for slot-based sessions.
5. **Staff Accountability Breakdown**: Per-staff counts of approvals, rejections, check-ins, session confirmations, and catering handoffs derived from `event_audit_logs` + searchable/filterable **Activity Log** table (filter by action type, actor, or target).

---

## 6. Public Attendee Flows (`/e/[slug]/*`) & Public API

1. **`/e/[slug]`**: Redirects to `/e/[slug]/register`.
2. **`/e/[slug]/register`**:
   - Enforces `status === "published"`, `isRegistrationOpen`, `registrationDeadline`, and `maxRegistrations`.
   - Always collects mandatory `name`, `email`, `phone`, `gender`, `university` (+ custom if Other), `faculty` (+ custom if Other), `major`.
   - Dynamically shows/requires `nationalId` + `nationalIdImg` (if `requiresNationalId`), `paymentImg` + `fees` instructions (if `requiresPayment`), and `customFieldsJson` inputs.
   - Validates multipart uploads (max 4 MiB total, max 2 MiB per file; JPG/PNG/WEBP for images, PDF when custom field type is `"pdf"`). Uploads to Cloudinary with automatic rollback/cleanup if any upload or DB insert fails.
   - Server-side validation: 14-digit Egyptian National ID (century `2|3`, real calendar birth date, valid Egyptian governorate code), Egyptian/E.164 phone via existing `src/lib/phone.ts` (`normalizePhoneNumber` + Egyptian mobile/landline check for `eg_phone`), email syntax + DNS MX lookup, and dynamic Zod schema from `customFieldsJson`.
   - If `requiresApproval === true`: saves with `approvedAt = null` and sends no email until approved.
   - If `requiresApproval === false`: auto-approves, generates the QR PNG buffer in memory (`qrcode`), logs `registration.auto_approved`, and emails confirmation immediately with the QR embedded as an inline CID attachment (`cid:attendance-qr@embs` — zero Cloudinary storage, works offline in Gmail/Apple Mail/Outlook).
3. **`/e/[slug]/sessions/[sessionId]`**:
   - Focused single-session booking page designed as the direct target of "Book" buttons on `embs.ieeecusb.org`.
   - Shows session details, live seats or Cairo time-slot grid, and attendee lookup input (`nationalId` if `requiresNationalId`, otherwise `email`).
   - Validates campaign `isBookingOpen`, approved registration, session visibility (`isShown`), duplicate booking prevention, per-attendee `maxSessionsPerAttendee` / per-category cap, and atomic slot/capacity check inside a DB transaction. Sends booking confirmation email with attendee QR code.
4. **`/e/[slug]/sessions`** (and `/e/[slug]/workshops` alias redirecting here):
   - Minimal fallback listing of visible sessions (`isShown === true`) with optional `?category=` filter and `?session=<id>` redirect to `/e/[slug]/sessions/[id]`.
5. **`GET /api/public/events/[slug]/availability`**:
   - Follows exact CORS pattern from `src/app/api/public/leaderboards/route.ts`.
   - Returns `{ slug, title, isRegistrationOpen, isBookingOpen, remainingRegistrations, sessions: [{ id, name, category, date, durationMinutes, slotDurationMinutes, parallelCapacity, bookingLimit, remainingSlots, isFull, bookingUrl, slots?: [{ start, label, capacity, booked, remaining }] }] }`.

---

## 7. Admin Workspace (`/events-admin/*`)

- **`/events-admin`**: Season-filtered campaign directory (Active Season / All Seasons / previous seasons) with rollup KPIs + **Create Campaign** modal (`master_admin` only).
- **`/events-admin/[slug]`** (mobile-first, 6 tabs filtered by staff role):
  1. **Attendees**: Live funnel pills, search (name/phone/email/nationalId), filter by status (All / Pending / Approved / Checked In / Catering), inspect uploaded ID/payment/custom files + `requiresReview` verification checkboxes, **Approve** (warns if `requiresReview` unchecked), **Reject & Delete** (with optional rejection reason + optional email), **Resend QR Email**, **Confirm Arrival**, **Mark/Reset Catering**, and **CSV / XLSX Export** (flattening custom answers).
  2. **Sessions**: Unified roster for all campaign sessions (filterable by category/session), search by name/phone, displays time-slot column when `slotDurationMinutes > 0`, **Confirm Attendance**, and **Cancel Booking** (`lead`/`approver`).
  3. **Organizers**: Search by name/position/university, **Mark/Reset Catering**, **`.xlsx` Bulk Import** (matching `Name`, `position`, `National Id number`, `University`, `major` with trimmed headers), **Add Organizer** (either chapter member via `<PersonPicker />` or external volunteer), and **Delete**.
  4. **Statistics & Audit**: Campaign funnel, daily registrations chart, demographics breakdown, session occupancy/show-up rates, per-staff accountability metrics, and filterable **Activity Log** (`event_audit_logs`).
  5. **Settings & Sessions**: Edit campaign status/toggles/deadlines/caps, branding image uploads to Cloudinary (with direct links to [`docs/EVENT_BRANDING_GUIDE.md`](./EVENT_BRANDING_GUIDE.md) & safe-zone dimensions), `customFieldsJson` builder, and `campaign_sessions` CRUD with one-click **Copy Link** buttons for `/e/[slug]/register` and each `/e/[slug]/sessions/[sessionId]`.
  6. **Staff**: Assign/remove chapter members in `event_staff` via `<PersonPicker />` (`master_admin` manages all roles; `lead` manages `approver` and `checkin`).
- **`/events-admin/[slug]/attendees/[id]`** (QR Scan Check-In View):
  - Mobile-first on-site card showing attendee profile, approval/arrival/catering status, one-tap **Confirm Arrival**, **Mark/Reset Catering**, and booked sessions list with one-tap **Confirm Attendance**.

---

## 8. External Dependencies Inventory

| Package | Where Used (Files) | Runtime | Purpose |
| --- | --- | --- | --- |
| **`zod`** | `src/lib/events-validation.ts`, `src/app/api/public/events/**`, `src/services/events.service.ts` | Server + Client | Compiles runtime validation schemas dynamically from each campaign's `customFieldsJson`, validates branding/settings JSON payloads, and validates registration/booking request bodies cleanly. |
| **`nodemailer`** (`+ @types/nodemailer`) | `src/lib/mailer.ts` | **Server-only** | Standalone SMTP transport exclusively for Events module confirmation/booking/rejection emails, including inline CID PNG attachments (`cid:attendance-qr@embs`) for attendance QR codes (never uploaded to Cloudinary). Completely skipped (including `verify()`) when `TESTING="true"`. Zero impact on HR/Portal auth. |
| **`cloudinary`** | `src/lib/cloudinary.ts` | **Server-only** | Uploads user/admin files only: National ID images, payment receipts, custom image/PDF fields, and campaign branding banners/logos — plus rollback deletion on failure/rejection. **Never** used for QR codes. |
| **`exceljs`** | `src/lib/events-spreadsheets.ts`, organizer import & attendee export routes/actions | **Server-only** | Actively maintained, vulnerability-free replacement for `xlsx@0.18.5`. Parses `.xlsx` organizer import sheets and generates formatted `.xlsx` attendee exports with flattened `customAnswersJson` columns. |

*(Reused existing code/packages with zero new dependency: `src/lib/phone.ts` for phone parsing/normalization/WhatsApp links, `qrcode` for in-memory QR PNG buffer generation, and `recharts` for Statistics charts.)*

---

## 9. Graphic Design Committee Guidelines

All allowed dimensions, aspect ratios, safe zones, dark/light-mode email rules, and downloadable SVG + PNG template overlays are documented in [`docs/EVENT_BRANDING_GUIDE.md`](./EVENT_BRANDING_GUIDE.md) with templates stored in [`docs/design-templates/`](./design-templates/).
