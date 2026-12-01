ALTER TABLE "applications" ADD COLUMN "reviewed_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "published_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "profile_change_requests" ADD COLUMN "reviewed_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "profile_change_requests" ADD COLUMN "reviewed_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Dates of past decisions and publications, from the application journal.
UPDATE "applications" a SET "reviewed_at" = j.at
FROM (
  SELECT "application_id", max("created_at") AS at FROM "application_activities"
  WHERE "action" IN ('APPLICATION_APPROVED', 'APPLICATION_REJECTED') GROUP BY "application_id"
) j
WHERE j."application_id" = a."id" AND a."reviewed_at" IS NULL;
--> statement-breakpoint
UPDATE "applications" a SET "published_at" = j.at
FROM (
  SELECT "application_id", min("created_at") AS at FROM "application_activities"
  WHERE "action" = 'APPLICATION_PUBLISHED' GROUP BY "application_id"
) j
WHERE j."application_id" = a."id" AND a."published_at" IS NULL;
--> statement-breakpoint
-- Reviews linked to their request since BACKEND_TASKS №34.
UPDATE "profile_change_requests" c SET "reviewed_at" = aa."created_at", "reviewed_by" = aa."actor_user_id"
FROM "application_activities" aa
WHERE aa."change_request_id" = c."id" AND aa."action" IN ('PROFILE_CHANGE_APPROVED', 'PROFILE_CHANGE_REJECTED') AND c."reviewed_at" IS NULL;
