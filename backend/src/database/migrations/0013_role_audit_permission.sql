-- BACKEND_TASKS №20: roles that manage the team and its roles also read the venue journal (venue.audit).
UPDATE "venue_roles"
SET "permissions" = array_append("permissions", 'venue.audit')
WHERE 'venue.roles_manage' = ANY("permissions") AND NOT ('venue.audit' = ANY("permissions"));
