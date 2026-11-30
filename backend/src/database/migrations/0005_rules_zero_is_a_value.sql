ALTER TABLE "venues" ALTER COLUMN "max_late_arrival_min" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "max_late_arrival_min" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "preorder_lead_min" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "preorder_lead_min" DROP NOT NULL;--> statement-breakpoint
-- Until now 0 meant "the default" for these two rules: keep that meaning as NULL, so 0 can be a real zero.
UPDATE "venues" SET "max_late_arrival_min" = NULL WHERE "max_late_arrival_min" = 0;--> statement-breakpoint
UPDATE "venues" SET "preorder_lead_min" = NULL WHERE "preorder_lead_min" = 0;
