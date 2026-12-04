// The team's decisions made in the CRM (TWENTY_PLAN T3). The Seatiko Twenty app sends them signed;
// Seatiko applies them as the admin with the member's email, with the same checks, journal and
// notifications as /admin.
import { z } from 'zod';

export const CRM_ACTIONS = [
  'application.take',
  'application.approve',
  'application.reject',
  'application.publish',
  'change.approve',
  'change.reject',
  'reservation.confirm',
  'reservation.decline',
  'reservation.cancel',
  'reservation.seat',
  'reservation.no_show',
  // Changes nothing here: the CRM app asks before it emails a reply, so only an admin's goes out.
  'support.reply',
] as const;
export type CrmAction = (typeof CRM_ACTIONS)[number];

/** Actions the guest or owner reads a reason for. */
const NEEDS_REASON: ReadonlySet<CrmAction> = new Set(['application.reject', 'reservation.decline', 'reservation.cancel']);

export const crmActionBody = z
  .object({
    action: z.enum(CRM_ACTIONS),
    id: z.string().min(1).max(200),
    reason: z.string().trim().max(1000).optional().default(''),
    actor_email: z.email().max(320),
  })
  .refine((b) => !NEEDS_REASON.has(b.action) || b.reason.length > 0, { message: 'reason_required', path: ['reason'] });

export type CrmActionBody = z.infer<typeof crmActionBody>;

/** "crm@a=seatiko@b, …" → crm email → Seatiko email (lower case). */
export function actorEmails(setting: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (setting ?? '').split(',')) {
    const [crm, seatiko] = pair.split('=').map((s) => s.trim().toLowerCase());
    if (crm && seatiko) out.set(crm, seatiko);
  }
  return out;
}

/** The Seatiko email a CRM member acts as: mapped, or the same one. */
export const seatikoEmailOf = (crmEmail: string, map: Map<string, string>) => map.get(crmEmail.trim().toLowerCase()) ?? crmEmail.trim().toLowerCase();
