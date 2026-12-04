import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext, RoutePayload } from 'twenty-sdk/logic-function';

import type { ActionResponse } from 'src/actions/team-actions';
import { sendTeamEmail } from 'src/email/send-team-email';
import { ownerLetter, type OwnerLetter, supportReply } from 'src/email/templates';
import { ACTION_FUNCTION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

// Where each kind of action finds the Seatiko id on the CRM record.
const SOURCE: Record<string, { plural: string; singular: string; key: string }> = {
  application: { plural: 'companies', singular: 'company', key: 'seatikoId' },
  change: { plural: 'changeRequests', singular: 'changeRequest', key: 'seatikoChangeRequestId' },
  reservation: { plural: 'reservations', singular: 'reservation', key: 'seatikoReservationId' },
};

type Body = { action?: string; recordId?: string; reason?: string };
type Company = { name?: string; restaurantEmails?: { primaryEmail?: string } };
const LETTERS: ReadonlySet<string> = new Set<OwnerLetter>(['application.approve', 'application.reject', 'application.publish', 'change.approve', 'change.reject']);
type Envelope = { data?: Record<string, Record<string, unknown> | undefined> };

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

// HMAC-SHA256 of `${timestamp}:${body}`, the scheme Seatiko checks (crm-actions.service.ts).
async function sign(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}:${body}`)));
}

/** Sends a signed decision to Seatiko, which accepts it only from a member who is a Seatiko admin. */
async function callSeatiko(action: string, id: string, reason: string, memberId: string): Promise<ActionResponse> {
  const apiUrl = process.env.SEATIKO_API_URL ?? '';
  const secret = process.env.SEATIKO_ACTIONS_SECRET ?? '';
  if (!apiUrl || !secret) return { ok: false, error: 'not_configured' };
  const member = await new RestApiClient().get<Envelope>(`/rest/workspaceMembers/${memberId}`);
  const body = JSON.stringify({ action, id, reason, actor_email: String(member.data?.workspaceMember?.userEmail ?? '') });
  const timestamp = String(Date.now());
  let res: Response;
  try {
    res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/v1/integrations/twenty/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Seatiko-Timestamp': timestamp, 'X-Seatiko-Signature': await sign(secret, timestamp, body) },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: 'unreachable' };
  }
  if (res.ok) return { ok: true };
  const answer = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, error: answer.error ?? `http_${res.status}` };
}

/** The team's answer to a support request, from their Gmail (T4); the request moves to "В работе". */
async function replyToSupport(recordId: string, answer: string, memberId: string): Promise<ActionResponse> {
  if (answer.trim().length < 2) return { ok: false, error: 'reason_required' };
  const rest = new RestApiClient();
  const { data } = await rest.get<Envelope>(`/rest/supportRequests/${recordId}`);
  const request = data?.supportRequest as { seatikoSupportId?: string; contactEmail?: { primaryEmail?: string }; message?: string; submittedAt?: string; personId?: string | null; supportStatus?: string } | undefined;
  if (!request) return { ok: false, error: 'not_found' };
  if (!request.seatikoSupportId) return { ok: false, error: 'no_seatiko_id' };
  // Asked first: nothing is emailed unless Seatiko says this member may answer.
  const allowed = await callSeatiko('support.reply', request.seatikoSupportId, '', memberId);
  if (!allowed.ok) return allowed;
  const letter = supportReply(answer, { message: request.message ?? '', submittedAt: request.submittedAt });
  const email = await sendTeamEmail({ to: request.contactEmail?.primaryEmail ?? '', ...letter, ...(request.personId ? { target: { objectNameSingular: 'person', recordId: request.personId } } : {}) });
  if (email !== 'sent') return { ok: false, error: `email_${email}` };
  if (request.supportStatus === 'NEW') await rest.patch(`/rest/supportRequests/${recordId}`, { supportStatus: 'IN_PROGRESS' });
  return { ok: true, email };
}

/** After a decision the owner gets a letter from the team's Gmail (T6); a missing mailbox is not an error. */
async function letterToOwner(action: OwnerLetter, source: string, record: Record<string, unknown> | undefined, reason: string) {
  const rest = new RestApiClient();
  const companyId = source === 'application' ? String(record?.id ?? '') : String(record?.restaurantId ?? '');
  if (!companyId) return 'no_address' as const;
  const company = (await rest.get<Envelope>(`/rest/companies/${companyId}`)).data?.company as Company | undefined;
  const { subject, text } = ownerLetter(action, company?.name ?? 'заведение', reason);
  return sendTeamEmail({ to: company?.restaurantEmails?.primaryEmail ?? '', subject, text, target: { objectNameSingular: 'company', recordId: companyId } });
}

const handler = async (event: RoutePayload, context: LogicFunctionExecutionContext): Promise<ActionResponse> => {
  const { action = '', recordId = '', reason = '' } = (event.body ?? {}) as Body;
  if (action === 'support.reply') return context.workspaceMemberId ? replyToSupport(recordId, reason, context.workspaceMemberId) : { ok: false, error: 'member_required' };
  const source = SOURCE[action.split('.')[0]];
  if (!source || !recordId) return { ok: false, error: 'invalid_action' };
  if (!context.workspaceMemberId) return { ok: false, error: 'member_required' };
  // The record is read as the member who clicked, so they see only what their role allows.
  const record = await new RestApiClient().get<Envelope>(`/rest/${source.plural}/${recordId}`);
  const seatikoId = String(record.data?.[source.singular]?.[source.key] ?? '');
  if (!seatikoId) return { ok: false, error: 'no_seatiko_id' };

  const result = await callSeatiko(action, seatikoId, reason.trim(), context.workspaceMemberId);
  if (!result.ok) return result;
  return { ok: true, ...(LETTERS.has(action) ? { email: await letterToOwner(action as OwnerLetter, action.split('.')[0], record.data?.[source.singular], reason) } : {}) };
};

export default defineLogicFunction({
  universalIdentifier: ACTION_FUNCTION_UNIVERSAL_IDENTIFIER,
  name: 'seatiko-action',
  description: 'Отправляет решение команды в Seatiko от имени нажавшего участника',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/seatiko/action', httpMethod: 'POST', isAuthRequired: true },
});
