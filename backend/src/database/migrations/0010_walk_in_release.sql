ALTER TABLE "sessions" ADD COLUMN "release_by" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "release_alerted_at" timestamp(6) with time zone;