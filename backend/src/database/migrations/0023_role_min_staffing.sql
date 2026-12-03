-- Minimum staffing per role (BACKEND_TASKS №31): rules the planner kept in the owner's browser.
ALTER TABLE "venue_roles" ADD COLUMN "min_staffing" jsonb DEFAULT '[]'::jsonb NOT NULL;