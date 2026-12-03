CREATE TABLE "shift_patterns" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"kind" text NOT NULL,
	"on_days" integer DEFAULT 0 NOT NULL,
	"off_days" integer DEFAULT 0 NOT NULL,
	"weekdays" integer[] DEFAULT '{}' NOT NULL,
	"start_date" text NOT NULL,
	"end_date" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"members" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "opening_hours" jsonb;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "floor_layout" jsonb;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "event_phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "event_telegram" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "cover_url" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "opening_hours" jsonb;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "event_phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "event_telegram" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "floor_tables" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "floor_layout" jsonb;--> statement-breakpoint
ALTER TABLE "venue_roles" ADD COLUMN "min_staffing" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "pattern_id" text;--> statement-breakpoint
CREATE INDEX "shift_patterns_venue_id_index" ON "shift_patterns" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "work_shifts_pattern_id_index" ON "work_shifts" USING btree ("pattern_id");