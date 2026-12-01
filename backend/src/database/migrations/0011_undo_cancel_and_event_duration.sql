ALTER TABLE "event_inquiries" ADD COLUMN "duration_min" integer;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "status_before_cancel" text DEFAULT '' NOT NULL;