-- Forward-only migration: Generalized Multi-Event Management Module
-- Strictly additive: zero changes to existing HR/Portal tables or data.

DO $$ BEGIN
  CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'published', 'archived');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "public"."event_staff_role" AS ENUM('lead', 'approver', 'checkin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "campaigns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "season_id" uuid REFERENCES "public"."seasons"("id") ON DELETE SET NULL,
  "cloned_from_campaign_id" uuid,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "status" "public"."campaign_status" DEFAULT 'draft' NOT NULL,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "registration_deadline" timestamp with time zone,
  "is_registration_open" boolean DEFAULT false NOT NULL,
  "is_booking_open" boolean DEFAULT false NOT NULL,
  "max_registrations" integer,
  "max_sessions_per_attendee" integer,
  "requires_national_id" boolean DEFAULT true NOT NULL,
  "requires_payment" boolean DEFAULT false NOT NULL,
  "requires_approval" boolean DEFAULT true NOT NULL,
  "has_sessions" boolean DEFAULT true NOT NULL,
  "has_catering" boolean DEFAULT false NOT NULL,
  "branding_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "custom_fields_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "archived_at" timestamp with time zone,
  "archived_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "campaigns_slug_idx" ON "campaigns" USING btree ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaigns_season_id_idx" ON "campaigns" USING btree ("season_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaigns_status_idx" ON "campaigns" USING btree ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "campaign_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "category" text DEFAULT 'Workshop' NOT NULL,
  "date" timestamp with time zone NOT NULL,
  "duration_minutes" integer DEFAULT 0 NOT NULL,
  "description" text,
  "booking_limit" integer DEFAULT 0 NOT NULL,
  "slot_duration_minutes" integer DEFAULT 0 NOT NULL,
  "parallel_capacity" integer DEFAULT 1 NOT NULL,
  "is_shown" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "campaign_sessions_campaign_id_idx" ON "campaign_sessions" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaign_sessions_category_idx" ON "campaign_sessions" USING btree ("campaign_id", "category");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "universities" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "universities_name_idx" ON "universities" USING btree ("name");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "faculties" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "faculties_name_idx" ON "faculties" USING btree ("name");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_registrations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text NOT NULL,
  "national_id" text,
  "is_male" boolean NOT NULL,
  "university_id" integer NOT NULL REFERENCES "public"."universities"("id") ON DELETE RESTRICT,
  "faculty_id" integer NOT NULL REFERENCES "public"."faculties"("id") ON DELETE RESTRICT,
  "other_university_name" text,
  "other_faculty_name" text,
  "major" text NOT NULL,
  "national_id_img" text,
  "payment_img" text,
  "custom_answers_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "field_verifications_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "approved_at" timestamp with time zone,
  "approved_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "confirmed_at" timestamp with time zone,
  "confirmed_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "catering_received_at" timestamp with time zone,
  "catering_received_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "event_registrations_campaign_id_idx" ON "event_registrations" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_registrations_created_at_idx" ON "event_registrations" USING btree ("campaign_id", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_registrations_campaign_national_id_uniq"
  ON "event_registrations" USING btree ("campaign_id", "national_id")
  WHERE ("national_id" IS NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_registrations_campaign_email_uniq"
  ON "event_registrations" USING btree ("campaign_id", lower("email"));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "registration_id" uuid NOT NULL REFERENCES "public"."event_registrations"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "public"."campaign_sessions"("id") ON DELETE CASCADE,
  "slot_start" timestamp with time zone,
  "confirmed_at" timestamp with time zone,
  "confirmed_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "event_bookings_registration_session_uniq"
  ON "event_bookings" USING btree ("registration_id", "session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_bookings_session_id_idx" ON "event_bookings" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_bookings_session_slot_idx" ON "event_bookings" USING btree ("session_id", "slot_start");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_bookings_registration_id_idx" ON "event_bookings" USING btree ("registration_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_staff" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE CASCADE,
  "person_id" uuid NOT NULL REFERENCES "public"."persons"("id") ON DELETE CASCADE,
  "role" "public"."event_staff_role" NOT NULL,
  "assigned_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "event_staff_campaign_person_uniq"
  ON "event_staff" USING btree ("campaign_id", "person_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_staff_person_id_idx" ON "event_staff" USING btree ("person_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_staff_campaign_id_idx" ON "event_staff" USING btree ("campaign_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_organizers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE CASCADE,
  "person_id" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "position" text DEFAULT 'Member' NOT NULL,
  "national_id" text,
  "university" text DEFAULT '' NOT NULL,
  "major" text DEFAULT '' NOT NULL,
  "catering_received_at" timestamp with time zone,
  "catering_received_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_by" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "event_organizers_campaign_id_idx" ON "event_organizers" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_organizers_person_id_idx" ON "event_organizers" USING btree ("person_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE CASCADE,
  "actor_person_id" uuid REFERENCES "public"."persons"("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "target_label" text,
  "metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "event_audit_logs_campaign_created_idx" ON "event_audit_logs" USING btree ("campaign_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_audit_logs_campaign_action_idx" ON "event_audit_logs" USING btree ("campaign_id", "action");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_audit_logs_actor_idx" ON "event_audit_logs" USING btree ("actor_person_id");
--> statement-breakpoint

-- Seed Egyptian Universities idempotently
INSERT INTO "universities" ("name") VALUES
  ('Cairo University'),
  ('Ain Shams University'),
  ('Military Technical College'),
  ('Alexandria University'),
  ('Mansoura University'),
  ('Assiut University'),
  ('Helwan University'),
  ('Tanta University'),
  ('Zagazig University'),
  ('Minia University'),
  ('Suez Canal University'),
  ('Menofia University'),
  ('Benha University'),
  ('Fayoum University'),
  ('Beni-Suef University'),
  ('Kafr El-Sheikh University'),
  ('Sohag University'),
  ('Port Said University'),
  ('Damanhour University'),
  ('Aswan University'),
  ('Damietta University'),
  ('Suez University'),
  ('Sadat City University'),
  ('Arish University'),
  ('Luxor University'),
  ('Matrouh University'),
  ('New Valley University'),
  ('Al-Azhar University'),
  ('American University in Cairo (AUC)'),
  ('German University in Cairo (GUC)'),
  ('British University in Egypt (BUE)'),
  ('Misr International University (MIU)'),
  ('Future University in Egypt (FUE)'),
  ('Modern Sciences and Arts University (MSA)'),
  ('October 6 University (O6U)'),
  ('Misr University for Science and Technology (MUST)'),
  ('Pharos University'),
  ('Nile University'),
  ('Zewail City of Science and Technology'),
  ('Egypt-Japan University of Science and Technology (E-JUST)'),
  ('Galala University'),
  ('King Salman International University'),
  ('Alamein International University')
ON CONFLICT ("name") DO NOTHING;
--> statement-breakpoint

-- Seed Faculties idempotently
INSERT INTO "faculties" ("name") VALUES
  ('Engineering'),
  ('Medicine'),
  ('Science'),
  ('Commerce'),
  ('Arts'),
  ('Law'),
  ('Pharmacy'),
  ('Dentistry'),
  ('Computers and Artificial Intelligence'),
  ('Agriculture'),
  ('Nursing'),
  ('Education'),
  ('Mass Communication'),
  ('Economics and Political Science'),
  ('Al-Alsun'),
  ('Archaeology'),
  ('Physical Therapy'),
  ('Veterinary Medicine'),
  ('Fine Arts'),
  ('Applied Arts'),
  ('Dar El-Ulum')
ON CONFLICT ("name") DO NOTHING;
