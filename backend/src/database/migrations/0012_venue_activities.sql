CREATE TABLE "venue_activities" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"actor_user_id" text DEFAULT '' NOT NULL,
	"actor_role" text DEFAULT 'system' NOT NULL,
	"actor_name" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text DEFAULT '' NOT NULL,
	"target_label" text DEFAULT '' NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "venue_activities_venue_id_created_at_index" ON "venue_activities" USING btree ("venue_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_activities_actor_user_id_index" ON "venue_activities" USING btree ("actor_user_id");