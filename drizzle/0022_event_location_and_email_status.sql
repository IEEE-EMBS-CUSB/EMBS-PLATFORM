-- Forward-only additive migration:
-- 1. Campaign & session location info
-- 2. Registration email delivery status tracking

ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "location_name" text;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "location_url" text;
--> statement-breakpoint
ALTER TABLE "campaign_sessions" ADD COLUMN IF NOT EXISTS "location" text;
--> statement-breakpoint
ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "last_email_status" text;
--> statement-breakpoint
ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "last_email_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "last_email_error" text;
