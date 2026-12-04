ALTER TABLE "staff_members" ADD COLUMN "on_shift_since" timestamp(6) with time zone;--> statement-breakpoint
CREATE TABLE "staff_clock_events" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"staff_id" text NOT NULL,
	"shift_id" text NOT NULL,
	"clocked_in_at" timestamp(6) with time zone NOT NULL,
	"clocked_out_at" timestamp(6) with time zone,
	"late" boolean DEFAULT false NOT NULL,
	"early_leave" boolean DEFAULT false NOT NULL,
	"auto_closed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "staff_clock_events_venue_id_index" ON "staff_clock_events" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "staff_clock_events_staff_id_index" ON "staff_clock_events" USING btree ("staff_id");--> statement-breakpoint
CREATE INDEX "staff_clock_events_shift_id_index" ON "staff_clock_events" USING btree ("shift_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_clock_events_open_staff_idx" ON "staff_clock_events" USING btree ("staff_id") WHERE "clocked_out_at" is null;
