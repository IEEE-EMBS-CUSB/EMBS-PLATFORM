CREATE TABLE IF NOT EXISTS "campaign_slug_aliases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action,
  "slug" text NOT NULL,
  "created_by" uuid REFERENCES "public"."persons"("id") ON DELETE set null ON UPDATE no action,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "campaign_slug_aliases_slug_uniq" ON "campaign_slug_aliases" USING btree ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaign_slug_aliases_campaign_id_idx" ON "campaign_slug_aliases" USING btree ("campaign_id");
