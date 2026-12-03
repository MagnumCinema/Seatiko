ALTER TABLE "menu_items" ADD COLUMN "stopped_until" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "stopped_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "stopped_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "stopped_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "image_wide_url" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "image_keys" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "menu_items_stopped_until_index" ON "menu_items" USING btree ("stopped_until");