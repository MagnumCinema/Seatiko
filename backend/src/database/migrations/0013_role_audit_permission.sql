-- BACKEND_TASKS №20: role permissions are now enforced.
-- Roles that manage the team and its roles also read the venue journal (venue.audit).
UPDATE "venue_roles"
SET "permissions" = array_append("permissions", 'venue.audit')
WHERE 'venue.roles_manage' = ANY("permissions") AND NOT ('venue.audit' = ANY("permissions"));
--> statement-breakpoint
-- Waiters serve drinks, so the preset waiter role checks a guest's age (guests.verify_18).
UPDATE "venue_roles"
SET "permissions" = array_append("permissions", 'guests.verify_18')
WHERE "key" = 'waiter' AND "is_system" AND NOT ('guests.verify_18' = ANY("permissions"));
