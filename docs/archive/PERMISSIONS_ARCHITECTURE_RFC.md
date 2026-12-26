# Permissions & Access Architecture RFC

> **Status:** Design notes / future RFC (not yet implemented).
> Current production authorization lives in [`src/lib/permissions.ts`](../src/lib/permissions.ts) and [`src/lib/events-permissions.ts`](../src/lib/events-permissions.ts).

This document captures the target permission architecture for the IEEE EMBS CUSB Platform, how it integrates with HR operations, Events (`campaigns`), and upcoming features like Certificates and Attendee Workshops.

---

## 1. Why the current role model needs to evolve

Right now, `roster_memberships.role` is a single enum (`master_admin`, `director`, `hr_admin`, `hr_member`, `committee_head`, `member`, `attendee`) doing two different jobs:

1. **Org-chart rank:** where a person sits in the chapter hierarchy (`master_admin`, `director`, `committee_head`, `member`, `attendee`).
2. **One committee's operational job:** HR powers (`hr_admin`, `hr_member`).

Because HR is baked into the enum, giving any other committee specialized platform access forces either new enum values (`pr_admin`, `gd_member`, etc.) or brittle `committee.slug === "x"` checks.

### Real triggers driving this design

1. **Unpublished leaderboard preview (Creative Director):** Creating "Star of the Month" designs before HR publishes the monthly snapshot requires read-only access to the unpublished leaderboard, without granting publish rights or HR access.
2. **Certificate template editor (Graphic Design committee):** Graphic Design members need edit access to certificate templates/layouts without gaining permission to award or revoke certificates.
3. **Event campaign creation:** Delegating campaign creation and archiving to an Events/Operations lead without making them `master_admin`.
4. **Attendee workshop instructors:** Allowing select regular committee members to create sessions, assign work, and grade **attendees** in a workshop without giving them `committee_head` powers over fellow committee members.

---

## 2. Three-layer authorization model

Rather than cramming every chapter and per-event rule into one giant Discord-style matrix, split authorization into three clean layers:

| Layer | Storage | Purpose | Examples |
| --- | --- | --- | --- |
| **1. Org Chart** | `roster_memberships` | Structural chapter identity per season. | `master_admin`, `director`, `committee_head`, `member`, `attendee` (plus legacy `hr_admin` / `hr_member` bridged during transition). |
| **2. Chapter Permission Manager** | `permission_templates` + `permission_assignments` | Long-lived chapter, track, and committee-scoped operational capabilities. Managed by `master_admin`. | Draft leaderboard preview, certificate templates, certificate awarding, contact inquiries, campaign creation, HR committee tracking. |
| **3. Resource-Scoped Teams** | Local tables per module (`event_staff`, future `workshop_staff`) | Short-lived, per-instance operational teams with real foreign keys (`ON DELETE CASCADE`) and local Lead delegation. | Event `lead` / `approver` / `checkin` per campaign; Workshop `lead` / `instructor` per attendee workshop. |

---

## 3. Chapter Permission Manager (`Subject -> Template -> Scope`)

Every grant in Layer 2 follows one shape:

### Subject (who receives the grant)

Either:
- **Specific person** (`person_id`), or
- **Dynamic group filter:**
  - **Org boundary:** `global`, `track:<id>`, or `committee:<id>`
  - **Org roles:** optional subset of `director`, `committee_head`, `hr_admin`, `hr_member`, `member` (empty means everyone in that org boundary)

Assigning to a committee (for example, `Committee: Graphic Design, All Roles`) automatically adds and removes access as members join or leave the committee roster.

### Capability catalog (typed in code)

Capabilities are fixed, typed keys defined in TypeScript (never freeform strings). Each capability declares:
- **Allowed levels:** e.g. `none | view | edit`, `none | view | manage`, `none | publish`, `none | issue`.
- **`scopeKind`:** controls which pickers appear in the UI (progressive disclosure):
  - `global_only`: hides org and target-role pickers.
  - `org`: shows org scope picker only.
  - `org_and_target_role`: shows org scope picker and target-role chips (`committee_head`, `hr_member`, `member`, `attendee`).

| Group | Capability key | Levels | `scopeKind` | Current code equivalent |
| --- | --- | --- | --- | --- |
| Chapter Admin | `seasons.lifecycle` | `none \| manage` | `global_only` | `canManageSeasons` |
| Chapter Admin | `seasons.settings` | `none \| view \| edit` | `global_only` | `canManageRubrics` |
| Chapter Admin | `committees` | `none \| view \| manage` | `global_only` | `canManageCommittees` / `canViewAllCommittees` |
| Chapter Admin | `roster` | `none \| view \| manage` | `global_only` | `canManageWhitelist` / `canAssignRoles` |
| Chapter Admin | `inquiries` | `none \| view \| manage` | `global_only` | `canManageContactInquiries` |
| Leaderboards & Stats | `leaderboard.draft` | `none \| view` | `global_only` | New (split from publishing) |
| Leaderboards & Stats | `leaderboard.publish` | `none \| publish` | `global_only` | `canPublishLeaderboard` |
| Leaderboards & Stats | `statistics` | `none \| view` | `org` | `canAccessHrModule("statistics")` |
| Leaderboards & Stats | `statistics.archived` | `none \| view` | `global_only` | `canSwitchStatisticsSeason` |
| Sessions & Attendance | `sessions` | `none \| view \| manage` | `org` | `canManageCommitteeSessions` |
| Sessions & Attendance | `attendance` | `none \| view \| manage` | `org` | `canManageCommitteeAttendance` |
| Tasks & Assignments | `assignments` | `none \| view \| manage` | `org_and_target_role` | `canManageWorkItem(..., "assignment")` |
| Tasks & Assignments | `hr_tasks` | `none \| view \| manage` | `org_and_target_role` | `canManageWorkItem(..., "task")` |
| Ledger & Feedback | `ledger` | `none \| view \| manage` | `org_and_target_role` | `canAwardBonus` |
| Ledger & Feedback | `feedback.public` | `none \| view \| write` | `org_and_target_role` | `canGiveFeedback` |
| Ledger & Feedback | `feedback.warnings` | `none \| issue` | `org_and_target_role` | `canIssueFeedbackWarnings` |
| Ledger & Feedback | `feedback.internal` | `none \| view \| write` | `org_and_target_role` | `canViewHiddenFeedback` |
| Extensible Modules | `events.campaigns` | `none \| manage` | `global_only` | `canCreateCampaign` / `canArchiveCampaign` |
| Extensible Modules | `certificates.templates` | `none \| view \| edit` | `global_only` | Planned |
| Extensible Modules | `certificates.awards` | `none \| view \| issue` | `org` | Planned |

### Scope (what the capability applies to)

Configured **per capability inside a template** (so a single template like `HR Committee Tracker` can view assignments for `committee_head + member` while awarding bonuses only to `member`):

- **Org scope:**
  - `global` (whole chapter)
  - `own_committee` / `own_track` (resolved dynamically from the actor's active membership so one `Committee Head` or `Track Director` template works for everyone)
  - `pinned_committee` (or `pinned_track`), set on the assignment itself (used when a person operates on a committee other than their home committee, such as an HR member tracking Embedded Systems)
- **Target roles (only for `org_and_target_role`):** subset of `committee_head`, `hr_member`, `member`, `attendee`.

### Three non-negotiable guardrails

1. **Additive only (no `DENY`, no priority order).** Effective permissions are strictly the union of all matching grants. Never introduce tri-state allow/deny overrides or role precedence ordering.
2. **Hardcoded safety invariants stay in code.** These are never configurable through templates:
   - Nobody can grade, verify, or award bonus points to themselves across any of their hats (`actor.personId !== target.personId`).
   - Nobody can ever view unpublished `internal_note` feedback written about themselves.
3. **Effective Permissions Inspector in the admin UI.** Because a person can match multiple grants (group + direct), the Permission Manager must include a read-only "Inspect Person" view listing every effective capability, its resolved scope/targets, and which assignment granted it.

---

## 4. How HR maps into this model

HR member permissions are **not** applied committee-wide with global scope.

- **`hr_admin`** maps to a `committee_head` of Human Resources plus a global **`HR Admin`** template (season settings, leaderboard publishing, chapter-wide sessions/attendance/tasks/ledger/feedback, plus `assignments:manage` on `own_committee` targeting `hr_member`).
- **`hr_member`** maps to a regular `member` of Human Resources plus the **`HR Committee Tracker`** template assigned per person with `pinned_committee` set to each committee they track (matching today's `hr_member_tracked_committees` table).

During rollout, existing `roster_memberships` roles (`master_admin`, `director`, `hr_admin`, `hr_member`, `committee_head`) remain intact and act as built-in implicit grants in the resolver so live `2026/2027` data needs zero destructive migration.

---

## 5. Events module (`event_staff`) assessment

The current Events permission architecture (`src/db/schema/events.ts`, `src/lib/events-permissions.ts`, `src/services/events/access.service.ts`) is on the right track and should **stay separate** from the chapter permission table:

- **Keep `event_staff` on `campaigns`:** real foreign keys with `ON DELETE CASCADE`, fast `(campaign_id, person_id)` lookups, clean separation of season lifecycle vs campaign lifecycle, and local delegation where an Event `lead` assigns `approver` and `checkin` staff inside `/events-admin/[slug]` without touching chapter-level permissions.
- **Keep identity bound to `persons.id`:** multi-hat members keep event access regardless of which portal hat is active.
- **Bridge point:** replace the `isMasterAdmin` check in `canCreateCampaign` / `canArchiveCampaign` with `events.campaigns:manage` from the Chapter Permission Manager once built.

### Rough edges in Events to address later

1. **Active-roster revocation for departed members:** `resolveEventActor` checks `persons.isActive`, and only checks active-season `roster_memberships` for `master_admin`. Non-master `event_staff` rows remain valid across seasons if `persons.isActive` is still true, and `canExportAttendees` currently allows exporting attendee PII on archived campaigns. Decide whether non-master event access requires an active-season roster membership.
2. **Bulk staffing shortcut:** Add a UI helper on the Event Staff tab ("Add all members of Committee X as Check-in") that inserts individual `event_staff` rows, avoiding manual one-by-one selection on large events without coupling the schema to committees.
3. **Single hierarchical role column (`lead > approver > checkin`):** Keep this as-is unless an actual event requires orthogonal jobs (e.g., catering-only volunteer without check-in access, or branding editor without attendee PII access).

---

## 6. Attendee Workshops integration

When attendee workshops go live, **do not grant regular teaching members `committee_head` permissions on their committee**, or they will gain power over their own committee peers.

Isolate attendee workshops from internal committee operations (via a dedicated `workshops` entity like `campaigns`, or an explicit `audience: "members" | "attendees"` boundary), and mirror the `event_staff` pattern with `workshop_staff`:

- **`lead`** (Committee Head or Workshop Coordinator): full control over the workshop's attendee sessions, assignments, grading, and attendance; can assign `instructor` staff.
- **`instructor`** (select committee members):
  - Can create attendee sessions and attendee assignments for that workshop.
  - Can edit or delete **only their own** sessions/assignments (or sessions where they are listed in `branch_session_instructors`).
  - Can grade attendee assignments across that workshop (UI defaults to a "My assignments" filter with a toggle for "All workshop assignments", recording `gradedBy` on every submission).

Avoid hard-locking grading strictly to `createdBy === actor` by default, since peer handoffs during exams and head-precreated sessions are common in student branches. If strict grading isolation is ever needed for a specific workshop, add an opt-in boolean toggle (`restrictGradingToAssignedInstructors`) on the workshop.

---

## 7. Forward-only schema sketch & rollout phases

### Proposed additive tables (forward-only Drizzle migration)

- **`permission_templates`**: `id`, `season_id` (nullable or season-scoped), `name`, `slug`, `description`, `is_system`, `grants_json` (typed map of `capabilityKey -> { level, orgScope?, targetRoles? }`), timestamps.
- **`permission_assignments`**: `id`, `season_id`, `template_id` (references `permission_templates.id` on delete cascade), `subject_type` (`person | group`), `person_id` (nullable FK to `persons.id`), `subject_track_id` (nullable FK to `committee_tracks.id`), `subject_committee_id` (nullable FK to `committees.id`), `subject_roles` (`text[]`, nullable), `pinned_committee_id` (nullable FK to `committees.id`), `pinned_track_id` (nullable FK to `committee_tracks.id`), `created_by`, `created_at`.

### Phased rollout

1. **Phase 1 (Additive foundation):** Add the capability catalog (`src/lib/capabilities.ts`), the two tables, the resolver (bridging existing `roster_memberships` roles as implicit grants), and the `/hr/permissions` UI with the **Inspect Person** tab. Immediately unlock `leaderboard.draft:view`, `inquiries`, `events.campaigns:manage`, and future `certificates.*`.
2. **Phase 2 (Gradual code migration):** Move route guards and service checks in `src/lib/permissions.ts` and `/hr/*` from `role === "..."` checks to capability helpers.
3. **Phase 3 (Attendee Workshops):** Introduce `workshops` + `workshop_staff` (`lead | instructor`) isolated from internal committee operations.
4. **Phase 4 (Optional, future season):** Retire `hr_admin` and `hr_member` as special enum values once all operational roles resolve cleanly through templates.

---

## 8. Open decisions before implementation

1. **System presets:** Should `master_admin` edit built-in templates (`Committee Head`, `Track Director`, `HR Committee Tracker`) in place, or keep system presets locked and require cloning to customize?
2. **Direct one-off grants:** Should `master_admin` be able to grant a single capability directly to a person without creating a named template, or should every grant go through a template for auditability?
3. **Departed event staff:** Should `resolveEventActor` require an active-season `roster_memberships` row for non-master `event_staff`, or intentionally allow alumni/cross-season helpers?
