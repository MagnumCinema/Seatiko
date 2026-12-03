CREATE TABLE "push_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"last_sent_at" timestamp(6) with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "shift_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "staff_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "preparing_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "served_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancelled_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancel_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "accepted_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "accepted_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "done_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "done_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiter_calls" ADD COLUMN "updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "closed_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "status_before_close" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "notified_via" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "locale" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "seat_alerted_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_members" ADD COLUMN "invite_token_hash" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_members" ADD COLUMN "invited_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "staff_members" ADD COLUMN "invite_expires_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "staff_members" ADD COLUMN "invited_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_members" ADD COLUMN "accepted_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "status_before_request" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_id_index" ON "push_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_members_invite_token_idx" ON "staff_members" USING btree ("invite_token_hash") WHERE "staff_members"."invite_token_hash" <> '';