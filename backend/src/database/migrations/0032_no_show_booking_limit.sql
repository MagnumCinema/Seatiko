ALTER TABLE "venues" ADD COLUMN "no_show_limit" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "no_show_limit_action" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "pending_reason" text DEFAULT '' NOT NULL;
