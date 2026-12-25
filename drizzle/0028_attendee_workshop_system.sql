-- Forward-only migration: Attendee & Workshop system
-- Adds additive audience isolation ('members' | 'attendees', defaulting to 'members')
-- across sessions, tasks, HR tracked committees, and monthly snapshots, plus
-- committee_attendee_instructors and Events-to-Attendee enrollment linkage.

ALTER TABLE "branch_sessions"
  ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'members' NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'branch_sessions_audience_check'
  ) THEN
    ALTER TABLE "branch_sessions"
      ADD CONSTRAINT "branch_sessions_audience_check"
      CHECK ("branch_sessions"."audience" IN ('members', 'attendees'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "branch_sessions" VALIDATE CONSTRAINT "branch_sessions_audience_check";
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "branch_sessions_season_committee_audience_idx"
  ON "branch_sessions" USING btree ("season_id", "committee_id", "audience");
--> statement-breakpoint

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'members' NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_audience_check'
  ) THEN
    ALTER TABLE "tasks"
      ADD CONSTRAINT "tasks_audience_check"
      CHECK ("tasks"."audience" IN ('members', 'attendees'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_audience_check";
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tasks_season_committee_audience_idx"
  ON "tasks" USING btree ("season_id", "committee_id", "audience");
--> statement-breakpoint

ALTER TABLE "tasks" DROP CONSTRAINT IF EXISTS "tasks_target_group_check";
--> statement-breakpoint
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_target_group_check"
  CHECK ("tasks"."target_group" IS NULL OR "tasks"."target_group" IN (
    'everyone',
    'all_heads',
    'all_members',
    'all_hr_members',
    'committee_all',
    'committee_heads',
    'committee_members',
    'all_attendees',
    'committee_attendees'
  ))
  NOT VALID;
--> statement-breakpoint
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_target_group_check";
--> statement-breakpoint

ALTER TABLE "hr_member_tracked_committees"
  ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'members' NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'hr_member_tracked_committees_audience_check'
  ) THEN
    ALTER TABLE "hr_member_tracked_committees"
      ADD CONSTRAINT "hr_member_tracked_committees_audience_check"
      CHECK ("hr_member_tracked_committees"."audience" IN ('members', 'attendees'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "hr_member_tracked_committees" VALIDATE CONSTRAINT "hr_member_tracked_committees_audience_check";
--> statement-breakpoint

DROP INDEX IF EXISTS "hr_tracked_committees_membership_committee_uniq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hr_tracked_committees_membership_committee_audience_uniq"
  ON "hr_member_tracked_committees" USING btree ("membership_id", "committee_id", "audience");
--> statement-breakpoint

ALTER TABLE "monthly_snapshots"
  ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'members' NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'monthly_snapshots_audience_check'
  ) THEN
    ALTER TABLE "monthly_snapshots"
      ADD CONSTRAINT "monthly_snapshots_audience_check"
      CHECK ("monthly_snapshots"."audience" IN ('members', 'attendees'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "monthly_snapshots" VALIDATE CONSTRAINT "monthly_snapshots_audience_check";
--> statement-breakpoint

DROP INDEX IF EXISTS "monthly_snapshots_season_month_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_snapshots_season_month_audience_idx"
  ON "monthly_snapshots" USING btree ("season_id", "month", "audience");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "committee_attendee_instructors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "season_id" uuid NOT NULL REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action,
  "committee_id" uuid NOT NULL REFERENCES "public"."committees"("id") ON DELETE cascade ON UPDATE no action,
  "membership_id" uuid NOT NULL REFERENCES "public"."roster_memberships"("id") ON DELETE cascade ON UPDATE no action,
  "assigned_by" uuid REFERENCES "public"."roster_memberships"("id") ON DELETE set null ON UPDATE no action,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "committee_attendee_instructors_comm_member_uniq"
  ON "committee_attendee_instructors" USING btree ("committee_id", "membership_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_attendee_instructors_season_id_idx"
  ON "committee_attendee_instructors" USING btree ("season_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_attendee_instructors_committee_id_idx"
  ON "committee_attendee_instructors" USING btree ("committee_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_attendee_instructors_membership_id_idx"
  ON "committee_attendee_instructors" USING btree ("membership_id");
--> statement-breakpoint

ALTER TABLE "campaigns"
  ADD COLUMN IF NOT EXISTS "target_committee_id" uuid REFERENCES "public"."committees"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "event_registrations"
  ADD COLUMN IF NOT EXISTS "enrolled_membership_id" uuid REFERENCES "public"."roster_memberships"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "event_registrations_enrolled_membership_id_idx"
  ON "event_registrations" USING btree ("enrolled_membership_id");
