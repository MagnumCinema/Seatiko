import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext, RoutePayload } from 'twenty-sdk/logic-function';

import type { ActionResponse } from 'src/actions/team-actions';
import { ACTION_FUNCTION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

// Where each kind of action finds the Seatiko id on the CRM record.
const SOURCE: Record<string, { plural: string; singular: string; key: string }> = {
  application: { plural: 'companies', singular: 'company', key: 'seatikoId' },
  change: { plural: 'changeRequests', singular: 'changeRequest', key: 'seatikoChangeRequestId' },
  reservation: { plural: 'reservations', singular: 'reservation', key: 'seatikoReservationId' },
};

type Body = { action?: string; recordId?: string; reason?: string };
type Envelope = { data?: Record<string, Record<string, unknown> | undefined> };

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

// HMAC-SHA256 of `${timestamp}:${body}`, the scheme Seatiko checks (crm-actions.service.ts).
async function sign(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}:${body}`)));
}

const handler = async (event: RoutePayload, context: LogicFunctionExecutionContext): Promise<ActionResponse> => {
  const { action = '', recordId = '', reason = '' } = (event.body ?? {}) as Body;
  const source = SOURCE[action.split('.')[0]];
  if (!source || !recordId) return { ok: false, error: 'invalid_action' };
  if (!context.workspaceMemberId) return { ok: false, error: 'member_required' };
  const apiUrl = process.env.SEATIKO_API_URL ?? '';
  const secret = process.env.SEATIKO_ACTIONS_SECRET ?? '';
  if (!apiUrl || !secret) return { ok: false, error: 'not_configured' };

  // Both reads run as the member who clicked, so they see only what their role allows.
  const rest = new RestApiClient();
  const member = await rest.get<Envelope>(`/rest/workspaceMembers/${context.workspaceMemberId}`);
  const record = await rest.get<Envelope>(`/rest/${source.plural}/${recordId}`);
  const email = String(member.data?.workspaceMember?.userEmail ?? '');
  const seatikoId = String(record.data?.[source.singular]?.[source.key] ?? '');
  if (!seatikoId) return { ok: false, error: 'no_seatiko_id' };

  const body = JSON.stringify({ action, id: seatikoId, reason: reason.trim(), actor_email: email });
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
};

export default defineLogicFunction({
  universalIdentifier: ACTION_FUNCTION_UNIVERSAL_IDENTIFIER,
  name: 'seatiko-action',
  description: 'Отправляет решение команды в Seatiko от имени нажавшего участника',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/seatiko/action', httpMethod: 'POST', isAuthRequired: true },
});
