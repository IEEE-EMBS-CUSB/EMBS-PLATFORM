ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "requires_university" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "requires_faculty" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "requires_major" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "event_registrations" ALTER COLUMN "university_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "event_registrations" ALTER COLUMN "faculty_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "event_registrations" ALTER COLUMN "major" DROP NOT NULL;
