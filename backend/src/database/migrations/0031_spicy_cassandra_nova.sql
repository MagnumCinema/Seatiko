CREATE TABLE "city_launch_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"city_id" text NOT NULL,
	"email" text NOT NULL,
	"user_id" text,
	"unsub_token" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp(6) with time zone,
	CONSTRAINT "city_launch_subscriptions_unsubToken_unique" UNIQUE("unsub_token")
);
--> statement-breakpoint
CREATE TABLE "venue_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reservation_id" text NOT NULL,
	"rating" integer NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "features" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "open_places" ADD COLUMN "features" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "city_launch_subscriptions" ADD CONSTRAINT "city_launch_subscriptions_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reviews" ADD CONSTRAINT "venue_reviews_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_launch_subscriptions_city_id_index" ON "city_launch_subscriptions" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX "city_launch_subscriptions_email_index" ON "city_launch_subscriptions" USING btree ("email");--> statement-breakpoint
CREATE INDEX "venue_reviews_venue_id_created_at_index" ON "venue_reviews" USING btree ("venue_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_reviews_user_id_index" ON "venue_reviews" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reviews_reservation_id_index" ON "venue_reviews" USING btree ("reservation_id");