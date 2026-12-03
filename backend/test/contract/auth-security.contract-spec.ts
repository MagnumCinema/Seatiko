import { api, BASE_URL, DEMO, login, newGuest, newOwner, outboxToken, pngBlob, VENUE_PROFILE } from './client.js';

// Accounts and sign-in: password reset (№13), email verification (№16), admin role and block
// (№74), sign-up limits, lower-cased emails, terms, failed sign-in limit, demo_login.

/** One request without the client's wait-and-retry on 429. */
async function raw(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(BASE_URL + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => undefined) };
}

const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@contract.test`;

describe('sign-up rules', () => {
  it('stores the email lower-cased and signs in whatever the case', async () => {
    const email = unique('Case').toUpperCase();
    const res = await api('POST', '/api/v1/auth/register', { body: { email: `  ${email} `, password: 'secret123', first_name: ' Ada ', terms_accepted: true, terms_version: '2026-11' } });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: email.toLowerCase(), first_name: 'Ada', email_verified: false });
    expect(res.body.user.terms_accepted_at).toBeTruthy();
    expect((await api('POST', '/api/v1/auth/login', { body: { email, password: 'secret123' } })).status).toBe(200);
    expect((await api('POST', '/api/v1/auth/register', { body: { email: email.toLowerCase(), password: 'secret123' } })).body).toEqual({ error: 'email_taken' });
  });

  it('owners need a name; names and passwords have a maximum', async () => {
    const owner = await api('POST', '/api/v1/auth/register', { body: { email: unique('o'), password: 'secret123', first_name: '   ', last_name: 'X', role: 'restaurant' } });
    expect(owner.status).toBe(400);
    expect(owner.body).toEqual({ error: 'name_required' });
    const long = await api('POST', '/api/v1/auth/register', { body: { email: unique('n'), password: 'secret123', first_name: 'a'.repeat(61) } });
    expect(long.body).toEqual({ error: 'name_too_long' });
    // 37 Cyrillic letters are 74 bytes: bcrypt would ignore the last ones.
    const pwd = await api('POST', '/api/v1/auth/register', { body: { email: unique('p'), password: 'я'.repeat(37) } });
    expect(pwd.body).toEqual({ error: 'password_too_long' });
  });
});

describe('failed sign-in limit', () => {
  it('after 5 wrong passwords answers 429 too_many_attempts with Retry-After', async () => {
    const { email } = await newGuest('lock');
    for (let i = 0; i < 5; i++) expect((await raw('POST', '/api/v1/auth/login', { email, password: 'wrong-password' })).status).toBe(401);
    const locked = await raw('POST', '/api/v1/auth/login', { email, password: 'secret123' });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toBe('too_many_attempts');
    expect(locked.body.retry_after).toBeGreaterThan(800);
    expect(Number(locked.headers.get('retry-after'))).toBe(locked.body.retry_after);
  });
});

describe('password reset (№13)', () => {
  it('answers ok for any address, without telling whether it has an account', async () => {
    const res = await api('POST', '/api/v1/auth/forgot-password', { body: { email: unique('nobody') } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('emails a link that sets a new password once and ends older sessions', async () => {
    const { email, token: oldSession } = await newGuest('reset');
    expect((await api('POST', '/api/v1/auth/forgot-password', { body: { email: email.toUpperCase() } })).status).toBe(200);
    const token = await outboxToken(email, 'password_reset');
    expect(token).toBeTruthy();
    // Tokens carry whole seconds: wait so the old session is strictly older than the reset.
    await new Promise((r) => setTimeout(r, 1100));
    const reset = await api('POST', '/api/v1/auth/reset-password', { body: { token, new_password: 'brand-new-1' } });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect(reset.body.user).toMatchObject({ email, email_verified: true });
    expect((await api('GET', '/api/v1/me', { token: reset.body.token })).status).toBe(200);
    const old = await api('GET', '/api/v1/me', { token: oldSession });
    expect(old.status).toBe(401);
    expect(old.body).toEqual({ error: 'session_revoked' });
    expect((await api('POST', '/api/v1/auth/reset-password', { body: { token, new_password: 'another-1' } })).body).toEqual({ error: 'token_used' });
    expect((await api('POST', '/api/v1/auth/reset-password', { body: { token: 'x'.repeat(43), new_password: 'another-1' } })).body).toEqual({ error: 'token_invalid' });
    expect((await api('POST', '/api/v1/auth/login', { body: { email, password: 'brand-new-1' } })).status).toBe(200);
  });
});

describe('email verification (№16)', () => {
  it('an owner sends the venue to review only after opening the emailed link', async () => {
    const email = unique('owner-verify');
    const reg = await api('POST', '/api/v1/auth/register', { body: { email, password: 'secret123', first_name: 'Olga', last_name: 'Test', role: 'restaurant' } });
    expect(reg.body.user.email_verified).toBe(false);
    const owner = reg.body.token;
    // The sign-up already sent a link: another one waits a minute.
    const again = await raw('POST', '/api/v1/auth/send-verification', undefined, owner);
    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ error: 'too_many_attempts' });

    const appId = (await api('POST', '/api/v1/restaurant/applications', { token: owner })).body.application.id;
    await api('PATCH', `/api/v1/restaurant/applications/${appId}`, { token: owner, body: VENUE_PROFILE });
    const form = new FormData();
    form.append('photo', pngBlob(), 'front.png');
    await api('POST', `/api/v1/restaurant/applications/${appId}/photos`, { token: owner, form });
    const early = await api('POST', `/api/v1/restaurant/applications/${appId}/submit`, { token: owner });
    expect(early.status).toBe(403);
    expect(early.body).toEqual({ error: 'email_not_verified' });

    const token = await outboxToken(email, 'email_verification');
    const verified = await api('POST', '/api/v1/auth/verify-email', { body: { token } });
    expect(verified.body).toEqual({ status: 'verified', email });
    expect((await api('GET', '/api/v1/me', { token: owner })).body.user.email_verified).toBe(true);
    expect((await api('POST', '/api/v1/auth/send-verification', { token: owner })).body).toMatchObject({ status: 'already_verified' });
    const submitted = await api('POST', `/api/v1/restaurant/applications/${appId}/submit`, { token: owner });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  });

  it('a guest can ask for a link too', async () => {
    const { token, email } = await newGuest('verify');
    expect((await api('POST', '/api/v1/auth/send-verification', { token })).body).toEqual({ status: 'sent', email });
    expect((await api('POST', '/api/v1/auth/verify-email', { body: { token: await outboxToken(email, 'email_verification') } })).status).toBe(200);
  });
});

describe('admin: platform role and block (№74)', () => {
  it('admins change roles, block and unblock; everything else is refused', async () => {
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const person = await newGuest('people');
    const path = `/api/v1/admin/people/${person.user.id}`;
    expect((await api('PATCH', path, { token: person.token, body: { role: 'admin' } })).status).toBe(403);
    expect((await api('PATCH', path, { token: admin, body: { role: 'owner' } })).body).toEqual({ error: 'invalid_role' });
    expect((await api('PATCH', path, { token: admin, body: {} })).body).toEqual({ error: 'nothing_to_change' });

    const staff = await api('PATCH', path, { token: admin, body: { role: 'staff', note: 'contract test' } });
    expect(staff.status).toBe(200);
    expect(staff.body.person).toMatchObject({ id: person.user.id, role: 'staff', blocked: false });

    const blocked = await api('PATCH', path, { token: admin, body: { blocked: true } });
    expect(blocked.body.person).toMatchObject({ blocked: true });
    expect((await api('GET', '/api/v1/me', { token: person.token })).body).toEqual({ error: 'account_blocked' });
    const signIn = await api('POST', '/api/v1/auth/login', { body: { email: person.email, password: person.password } });
    expect(signIn.status).toBe(403);
    expect(signIn.body).toEqual({ error: 'account_blocked' });
    const listed = (await api('GET', '/api/v1/admin/people', { token: admin })).body.people.find((p: any) => p.id === person.user.id);
    expect(listed).toMatchObject({ role: 'staff', blocked: true });

    expect((await api('PATCH', path, { token: admin, body: { blocked: false } })).body.person.blocked).toBe(false);
    expect((await api('GET', '/api/v1/me', { token: person.token })).status).toBe(200);

    const me = (await api('GET', '/api/v1/me', { token: admin })).body.user;
    expect((await api('PATCH', `/api/v1/admin/people/${me.id}`, { token: admin, body: { role: 'guest' } })).body).toEqual({ error: 'cannot_change_self' });
    expect((await api('PATCH', '/api/v1/admin/people/no-such-user', { token: admin, body: { role: 'guest' } })).status).toBe(404);
  });
});

describe('demo sign-in flag', () => {
  it('auth/providers says whether the demo accounts exist here', async () => {
    const res = await api('GET', '/api/v1/auth/providers');
    expect(res.body.demo_login).toBe(true);
  });
});

describe('owners from the shared helper', () => {
  it('newOwner() has a verified email', async () => {
    const { token } = await newOwner();
    expect((await api('GET', '/api/v1/me', { token })).body.user.email_verified).toBe(true);
  });
});
