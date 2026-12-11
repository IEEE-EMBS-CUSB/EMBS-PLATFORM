DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_target_type_check'
  ) THEN
    ALTER TABLE "tasks"
      ADD CONSTRAINT "tasks_target_type_check"
      CHECK ("tasks"."target_type" IS NULL OR "tasks"."target_type" IN ('specific_person', 'group'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_target_type_check";
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_target_group_check'
  ) THEN
    ALTER TABLE "tasks"
      ADD CONSTRAINT "tasks_target_group_check"
      CHECK ("tasks"."target_group" IS NULL OR "tasks"."target_group" IN ('everyone', 'all_heads', 'all_members', 'all_hr_members', 'committee_all', 'committee_heads', 'committee_members'))
      NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_target_group_check";