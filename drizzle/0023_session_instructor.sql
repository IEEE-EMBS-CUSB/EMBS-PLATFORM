-- Forward-only additive migration: optional instructor/speaker name on campaign_sessions
ALTER TABLE "campaign_sessions" ADD COLUMN IF NOT EXISTS "instructor_name" text;
