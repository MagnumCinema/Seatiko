-- Staff panel (BACKEND_TASKS №52, №55, №56, №15): backfill of the new columns and live floor events.

-- Rows from before the new columns: the last known change and when an invitation went out.
UPDATE "waiter_calls" SET "updated_at" = "created_at";
--> statement-breakpoint
UPDATE "waitlist_entries" SET "updated_at" = COALESCE("closed_at", "seated_at", "notified_at", "created_at");
--> statement-breakpoint
UPDATE "waitlist_entries" SET "closed_by" = CASE WHEN "status" = 'EXPIRED' THEN 'system' ELSE 'staff' END
  WHERE "status" IN ('LEFT', 'EXPIRED') AND "closed_by" = '';
--> statement-breakpoint
UPDATE "staff_members" SET "invited_at" = "created_at" WHERE "status" = 'INVITED' AND "invited_at" IS NULL;
--> statement-breakpoint

-- Every change of a waiter call, order, waitlist entry, table or booking is announced on the
-- channel `seatiko_live` after its transaction commits (NOTIFY is transactional), so the staff
-- stream (GET /api/v1/staff/stream) sees changes made by any path and any API instance.
CREATE OR REPLACE FUNCTION "seatiko_live_notify"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM pg_notify('seatiko_live', json_build_object(
    'venue_id', r.venue_id,
    'kind', TG_ARGV[0],
    'id', r.id,
    'op', lower(TG_OP),
    'status', r.status
  )::text);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "waiter_calls_live" AFTER INSERT OR DELETE ON "waiter_calls" FOR EACH ROW EXECUTE FUNCTION "seatiko_live_notify"('call');
--> statement-breakpoint
CREATE TRIGGER "waiter_calls_live_update" AFTER UPDATE ON "waiter_calls" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "seatiko_live_notify"('call');
--> statement-breakpoint
CREATE TRIGGER "orders_live" AFTER INSERT OR DELETE ON "orders" FOR EACH ROW EXECUTE FUNCTION "seatiko_live_notify"('order');
--> statement-breakpoint
CREATE TRIGGER "orders_live_update" AFTER UPDATE ON "orders" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "seatiko_live_notify"('order');
--> statement-breakpoint
CREATE TRIGGER "waitlist_entries_live" AFTER INSERT OR DELETE ON "waitlist_entries" FOR EACH ROW EXECUTE FUNCTION "seatiko_live_notify"('waitlist');
--> statement-breakpoint
CREATE TRIGGER "waitlist_entries_live_update" AFTER UPDATE ON "waitlist_entries" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "seatiko_live_notify"('waitlist');
--> statement-breakpoint
CREATE TRIGGER "tables_live" AFTER INSERT OR DELETE ON "tables" FOR EACH ROW EXECUTE FUNCTION "seatiko_live_notify"('table');
--> statement-breakpoint
CREATE TRIGGER "tables_live_update" AFTER UPDATE ON "tables" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "seatiko_live_notify"('table');
--> statement-breakpoint
CREATE TRIGGER "reservations_live" AFTER INSERT OR DELETE ON "reservations" FOR EACH ROW EXECUTE FUNCTION "seatiko_live_notify"('reservation');
--> statement-breakpoint
CREATE TRIGGER "reservations_live_update" AFTER UPDATE ON "reservations" FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION "seatiko_live_notify"('reservation');
