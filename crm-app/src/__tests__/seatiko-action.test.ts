import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  sendEmail: vi.fn(),
  trace: [] as string[],
}));

vi.mock('twenty-client-sdk/rest', () => ({
  RestApiClient: class {
    get = mocks.get;
    patch = mocks.patch;
  },
}));
vi.mock('twenty-sdk/define', () => ({ defineLogicFunction: (definition: unknown) => definition }));
vi.mock('src/email/send-team-email', () => ({ sendTeamEmail: mocks.sendEmail }));

import action from 'src/logic-functions/seatiko-action';

type Reply = { ok: boolean; error?: string; email?: string };
const handler = (action as unknown as {
  handler: (event: { body: Record<string, string> }, context: { workspaceMemberId?: string }) => Promise<Reply>;
}).handler;

const fetchMock = vi.fn<typeof fetch>();
const nativeFetch = globalThis.fetch.bind(globalThis);
const liveBase = process.env.QA_API_BASE ?? '';
let request: Record<string, unknown> | undefined;
let actorEmail = 'admin@example.test';

function invoke(reason = 'We have checked your request.', memberId: string | undefined = 'member-1') {
  return handler({ body: { action: 'support.reply', recordId: 'crm-support-1', reason } }, { workspaceMemberId: memberId });
}

beforeEach(() => {
  mocks.get.mockReset();
  mocks.patch.mockReset();
  mocks.sendEmail.mockReset();
  mocks.trace.length = 0;
  fetchMock.mockReset();
  actorEmail = 'admin@example.test';
  request = {
    seatikoSupportId: 'seatiko-support-1',
    contactEmail: { primaryEmail: 'person@example.test' },
    message: 'Can you help?',
    supportStatus: 'NEW',
  };
  vi.stubEnv('SEATIKO_API_URL', 'http://seatiko.test');
  vi.stubEnv('SEATIKO_ACTIONS_SECRET', 'test-actions-secret');
  mocks.get.mockImplementation(async (path: string) => {
    mocks.trace.push(path.includes('workspaceMembers') ? 'member' : 'support');
    return path.includes('workspaceMembers')
      ? { data: { workspaceMember: { userEmail: actorEmail } } }
      : { data: { supportRequest: request } };
  });
  mocks.patch.mockImplementation(async () => { mocks.trace.push('patch'); });
  mocks.sendEmail.mockImplementation(async () => { mocks.trace.push('email'); return 'sent'; });
  fetchMock.mockImplementation(async () => {
    mocks.trace.push('preflight');
    return Response.json({ action: 'support.reply', result: { allowed: true } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('support.reply authorization before sending email', () => {
  it('signs a Seatiko preflight and waits for authorization before email and status update', async () => {
    let allow!: (response: Response) => void;
    fetchMock.mockImplementation(() => {
      mocks.trace.push('preflight');
      return new Promise<Response>((resolve) => { allow = resolve; });
    });
    const reply = invoke();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    allow(Response.json({ action: 'support.reply', result: { allowed: true } }));
    await expect(reply).resolves.toEqual({ ok: true, email: 'sent' });
    expect(mocks.trace).toEqual(['support', 'member', 'preflight', 'email', 'patch']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://seatiko.test/api/v1/integrations/twenty/actions');
    const body = String(init?.body);
    expect(JSON.parse(body)).toEqual({ action: 'support.reply', id: 'seatiko-support-1', reason: '', actor_email: 'admin@example.test' });
    const headers = new Headers(init?.headers);
    expect(headers.get('X-Seatiko-Signature')).toBe(createHmac('sha256', 'test-actions-secret').update(headers.get('X-Seatiko-Timestamp') + ':' + body).digest('hex'));
  });

  it.each(['actor_not_admin', 'invalid_signature'])('does not email or change status after Seatiko refuses %s', async (error) => {
    fetchMock.mockImplementation(async () => {
      mocks.trace.push('preflight');
      return Response.json({ error }, { status: error === 'actor_not_admin' ? 403 : 401 });
    });
    await expect(invoke()).resolves.toEqual({ ok: false, error });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('does not email when the preflight cannot reach Seatiko', async () => {
    fetchMock.mockRejectedValue(new TypeError('network unavailable'));
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'unreachable' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('does not email when Seatiko returns a non-JSON error', async () => {
    fetchMock.mockResolvedValue(new Response('bad gateway', { status: 502 }));
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'http_502' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('requires a member before looking up the request', async () => {
    await expect(handler({ body: { action: 'support.reply', recordId: 'crm-support-1', reason: 'An answer' } }, {})).resolves.toEqual({ ok: false, error: 'member_required' });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('requires an answer before making any request', async () => {
    await expect(invoke(' ')).resolves.toEqual({ ok: false, error: 'reason_required' });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires an existing support request', async () => {
    request = undefined;
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'not_found' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('requires a Seatiko id before asking for authorization', async () => {
    delete request!.seatikoSupportId;
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'no_seatiko_id' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('does not send when authorization is not configured', async () => {
    vi.stubEnv('SEATIKO_ACTIONS_SECRET', '');
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('does not advance status when the authorized email fails', async () => {
    mocks.sendEmail.mockResolvedValue('failed');
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'email_failed' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('does not rewrite an already active support request status', async () => {
    request!.supportStatus = 'IN_PROGRESS';
    await expect(invoke()).resolves.toEqual({ ok: true, email: 'sent' });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.patch).not.toHaveBeenCalled();
  });
});

// Run only against the explicitly supplied disposable Seatiko API. Twenty reads and
// email delivery remain fakes; authorization goes through HTTP, HMAC and PostgreSQL.
describe.runIf(Boolean(liveBase))('support.reply against a disposable Seatiko API', () => {
  beforeEach(() => {
    expect(new URL(liveBase).hostname).toBe('127.0.0.1');
    vi.stubEnv('SEATIKO_API_URL', liveBase);
    vi.stubEnv('SEATIKO_ACTIONS_SECRET', 'contract-actions-secret-0123');
    actorEmail = 'crm-team@seatiko.test';
    fetchMock.mockImplementation(async (input, init) => {
      mocks.trace.push('preflight');
      const response = await nativeFetch(input, init);
      mocks.trace.push('preflight:' + response.status);
      return response;
    });
  });

  it('authorizes the mapped admin before sending the reply', async () => {
    await expect(invoke()).resolves.toEqual({ ok: true, email: 'sent' });
    expect(mocks.trace).toEqual(['support', 'member', 'preflight', 'preflight:200', 'email', 'patch']);
  });

  it('does not send a guest member reply or update CRM status', async () => {
    actorEmail = 'guest@seatiko.local';
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'actor_not_admin' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.trace).toContain('preflight:403');
  });

  it('does not send when the actual Seatiko API refuses the signature', async () => {
    vi.stubEnv('SEATIKO_ACTIONS_SECRET', 'wrong-test-fixture');
    await expect(invoke()).resolves.toEqual({ ok: false, error: 'invalid_signature' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.trace).toContain('preflight:401');
  });
});
