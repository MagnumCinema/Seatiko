-- Stages of an order and of a waiter call for the staff panel (BACKEND_TASKS №52); old rows keep them empty.
ALTER TABLE "orders" ADD COLUMN "preparing_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "served_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancelled_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancel_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "accepted_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "accepted_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "done_at" timestamp(6) with time zone;