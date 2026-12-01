ALTER TABLE "reservations" ADD COLUMN "seated_at" timestamp(6) with time zone;--> statement-breakpoint
-- Bookings already seated: the start of their first table session.
UPDATE "reservations" r SET "seated_at" = s.started
FROM (SELECT "reservation_id", min("started_at") AS started FROM "sessions" WHERE "reservation_id" IS NOT NULL GROUP BY "reservation_id") s
WHERE s."reservation_id" = r."id" AND r."seated_at" IS NULL;
