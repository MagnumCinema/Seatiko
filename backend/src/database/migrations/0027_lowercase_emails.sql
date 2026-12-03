-- Emails are stored lower-cased and trimmed from now on (sign-up, sign-in and lookups
-- normalise them). Existing rows are normalised too. users_email_lower_idx already keeps
-- lower(email) unique, so only surrounding spaces could collide: such a row is left as it is
-- (case-insensitive lookups still find it) instead of failing the migration.
UPDATE "users" AS u
SET "email" = lower(btrim(u."email"))
WHERE u."email" <> lower(btrim(u."email"))
  AND NOT EXISTS (
    SELECT 1 FROM "users" AS o
    WHERE o."id" <> u."id" AND lower(btrim(o."email")) = lower(btrim(u."email"))
  );
--> statement-breakpoint
-- Accounts created with Google: Google verified the address (only verified addresses may sign up).
UPDATE "users" AS u
SET "email_verified_at" = i."created_at"
FROM "user_identities" AS i
WHERE i."user_id" = u."id"
  AND i."provider" = 'google'
  AND u."email_verified_at" IS NULL
  AND lower(i."email") = lower(u."email");
