ALTER TABLE "venues" ADD COLUMN "booking_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "waitlist_call_min" integer;