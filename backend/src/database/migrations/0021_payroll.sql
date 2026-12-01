CREATE TABLE "pay_adjustments" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"staff_id" text NOT NULL,
	"day" text NOT NULL,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_periods" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"from_day" text NOT NULL,
	"to_day" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"snapshot" jsonb,
	"locked_at" timestamp(6) with time zone,
	"locked_by" text DEFAULT '' NOT NULL,
	"exported_at" timestamp(6) with time zone,
	"export_count" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"role_key" text DEFAULT '' NOT NULL,
	"staff_id" text DEFAULT '' NOT NULL,
	"pay_type" text NOT NULL,
	"rate" integer DEFAULT 0 NOT NULL,
	"commission_basis" text DEFAULT 'NONE' NOT NULL,
	"commission_pct" double precision DEFAULT 0 NOT NULL,
	"overtime_rate" double precision DEFAULT 1.5 NOT NULL,
	"night_bonus" double precision DEFAULT 0.5 NOT NULL,
	"holiday_rate" double precision DEFAULT 2 NOT NULL,
	"valid_from" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_rates" (
	"code" text NOT NULL,
	"value" double precision NOT NULL,
	"valid_from" text NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	CONSTRAINT "tax_rates_code_valid_from_pk" PRIMARY KEY("code","valid_from")
);
--> statement-breakpoint
CREATE TABLE "venue_daily_revenue" (
	"venue_id" text NOT NULL,
	"day" text NOT NULL,
	"amount" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_daily_revenue_venue_id_day_pk" PRIMARY KEY("venue_id","day")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "served_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "worked_start" text;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "worked_end" text;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "worked_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "work_shifts" ADD COLUMN "worked_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "pay_adjustments_venue_id_day_index" ON "pay_adjustments" USING btree ("venue_id","day");--> statement-breakpoint
CREATE INDEX "pay_periods_venue_id_index" ON "pay_periods" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "pay_rules_venue_id_index" ON "pay_rules" USING btree ("venue_id");--> statement-breakpoint
-- Moldova 2026 (docs/PAYROLL_RESEARCH.md); confirm with the accountant before relying on them.
INSERT INTO "tax_rates" ("code", "value", "valid_from", "source") VALUES
  ('CAS_EMPLOYER', 0.24, '2026-01-01', 'Legea BASS 2026'),
  ('CNAM_EMPLOYEE', 0.09, '2026-01-01', 'Legea FAOAM 2026'),
  ('INCOME_TAX', 0.12, '2026-01-01', 'Codul fiscal art. 15'),
  ('PERSONAL_EXEMPTION_YEAR', 29700, '2026-01-01', 'Codul fiscal art. 33'),
  ('MIN_WAGE_MONTH', 6300, '2026-01-01', 'HG 771/2025'),
  ('MIN_WAGE_HOUR', 37.28, '2026-01-01', 'HG 771/2025')
ON CONFLICT DO NOTHING;
