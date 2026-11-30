ALTER TABLE "venues" ADD COLUMN "booking_horizon_days" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "min_notice_min" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "min_party_size" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "max_party_size" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "turnover_buffer_min" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "free_cancel_before_min" integer;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "cancelled_late" boolean DEFAULT false NOT NULL;