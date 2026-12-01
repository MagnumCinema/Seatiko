CREATE TABLE "ownership_transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"from_user_id" text NOT NULL,
	"to_user_id" text NOT NULL,
	"to_email" text NOT NULL,
	"keep_role" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp(6) with time zone
);
--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ownership_transfers_to_user_id_status_index" ON "ownership_transfers" USING btree ("to_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "ownership_transfers_one_pending" ON "ownership_transfers" USING btree ("application_id") WHERE "ownership_transfers"."status" = 'PENDING';