ALTER TABLE "tables" ADD COLUMN "cleaning_since" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "cancelled_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "cancel_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "tables_reservation_id_index" ON "tables" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "sessions_table_id_status_index" ON "sessions" USING btree ("table_id","status");--> statement-breakpoint
CREATE INDEX "sessions_reservation_id_index" ON "sessions" USING btree ("reservation_id");