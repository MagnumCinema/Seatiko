import { formatDbTime } from '../../core/time/time.js';
import type { UserRecord } from './accounts.repository.js';
import { hasRealEmail } from './no-email.js';

/** The user JSON of the Go API (no password hash or storage key; omitempty fields left out). */
export function presentUser(u: UserRecord) {
  const realEmail = hasRealEmail(u.email);
  return {
    id: u.id,
    /** '' for an account created with Telegram (or Apple without an email) until one is added. */
    email: realEmail ? u.email : '',
    has_email: realEmail,
    ...(u.phone ? { phone: u.phone } : {}),
    first_name: u.firstName,
    last_name: u.lastName,
    display_name: u.displayName,
    locale: u.locale,
    role: u.role,
    ...(u.dietPreferences.length ? { diet_preferences: u.dietPreferences } : {}),
    ...(u.favoriteVenues.length ? { favorite_venues: u.favoriteVenues } : {}),
    ...(u.avatarUrl ? { avatar_url: u.avatarUrl } : {}),
    ...(u.deletedAt ? { deleted_at: formatDbTime(u.deletedAt) } : {}),
    /** false for an account created with Google until it sets a password. */
    has_password: Boolean(u.passwordHash),
    /** The person proved they read mail at `email` (link, Google or password reset). */
    email_verified: Boolean(u.emailVerifiedAt),
    ...(u.termsAcceptedAt ? { terms_accepted_at: formatDbTime(u.termsAcceptedAt) } : {}),
    adult_preorder_allowed: u.adultPreorderAllowed,
    ...(u.adultVerification ? { adult_verification: u.adultVerification } : {}),
    created_at: formatDbTime(u.createdAt),
    updated_at: formatDbTime(u.updatedAt),
  };
}

export type UserJson = ReturnType<typeof presentUser>;

/** A row of the admin console's people list (GET /admin/people, PATCH /admin/people/:id). */
export function presentAdminPerson(u: UserRecord) {
  return {
    id: u.id,
    email: u.email,
    ...(u.phone ? { phone: u.phone } : {}),
    first_name: u.firstName,
    last_name: u.lastName,
    display_name: u.displayName,
    role: u.role,
    locale: u.locale,
    email_verified: Boolean(u.emailVerifiedAt),
    blocked: Boolean(u.blockedAt),
    ...(u.blockedAt ? { blocked_at: formatDbTime(u.blockedAt) } : {}),
    ...(u.deletedAt ? { deleted_at: formatDbTime(u.deletedAt) } : {}),
    created_at: formatDbTime(u.createdAt),
    crm_object: 'People',
  };
}
