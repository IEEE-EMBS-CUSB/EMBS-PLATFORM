-- Forward-only migration: Contact inquiries submitted from the public IEEE EMBS website.
-- Strictly additive: zero changes to existing HR/Portal or Events tables.

DO $$ BEGIN
  CREATE TYPE "public"."contact_inquiry_status" AS ENUM('new', 'read', 'replied');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "contact_inquiries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "organization" text,
  "topic" text NOT NULL,
  "message" text NOT NULL,
  "status" "public"."contact_inquiry_status" DEFAULT 'new' NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "contact_inquiries_status_idx"
  ON "contact_inquiries" USING btree ("status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "contact_inquiries_submitted_at_idx"
  ON "contact_inquiries" USING btree ("submitted_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "contact_inquiries_created_at_idx"
  ON "contact_inquiries" USING btree ("created_at");
