ALTER TABLE "staff_members" ADD COLUMN "phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Merge repeated invitations of one e-mail in a venue (BACKEND_TASKS №44): the oldest membership stays,
-- the others' shifts move to it, then the copies go.
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY venue_id, lower(email) ORDER BY (status = 'ACTIVE') DESC, created_at, id) AS keep
  FROM staff_members
)
UPDATE work_shifts s SET staff_id = r.keep FROM ranked r WHERE s.staff_id = r.id AND r.id <> r.keep;--> statement-breakpoint
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY venue_id, lower(email) ORDER BY (status = 'ACTIVE') DESC, created_at, id) AS keep
  FROM staff_members
)
DELETE FROM staff_members m USING ranked r WHERE m.id = r.id AND r.id <> r.keep;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_members_venue_email_idx" ON "staff_members" USING btree ("venue_id",lower("email"));