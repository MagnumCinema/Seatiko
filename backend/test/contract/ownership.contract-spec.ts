import { api, newGuest, newOwner, publishedVenue } from './client.js';

// BACKEND_TASKS №21: handing a venue over to another account, and the co-owner role.

const t = (s: string) => ({ ru: s, en: s, ro: s });
const offers = (appId: string) => `/api/v1/restaurant/applications/${appId}/ownership-transfers`;
const me = async (token: string) => (await api('GET', '/api/v1/me', { token })).body.user;
const myVenues = async (token: string) => (await api('GET', '/api/v1/me/venues', { token })).body.venues;
const kinds = async (token: string) => (await api('GET', '/api/v1/me/notifications', { token })).body.notifications.map((n: any) => n.kind);

describe('ownership transfer (№21)', () => {
  it('hands a venue over; the previous owner stays as a co-owner', async () => {
    const venue = await publishedVenue();
    const heir = await newGuest('heir');

    // Who may offer, and to whom.
    expect((await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: 'nobody-here@contract.test' } })).body.error).toBe('user_not_found');
    expect((await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: venue.ownerEmail } })).body.error).toBe('already_owner');
    const stranger = await newOwner();
    expect((await api('POST', offers(venue.appId), { token: stranger.token, body: { email: heir.email } })).status).toBe(403);
    expect((await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: heir.email, keep_role: 'pilot' } })).body.error).toBe('unknown_role');

    // An offer, cancelled, then made again.
    const first = await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: heir.email.toUpperCase(), keep_role: 'co_owner' } });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.transfer).toMatchObject({ status: 'PENDING', keep_role: 'co_owner', to: { email: heir.email, name: 'Test Guest' }, venue_id: venue.venueId });
    expect((await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: heir.email } })).body.error).toBe('transfer_pending');
    expect((await api('GET', '/api/v1/me/ownership-transfers', { token: heir.token })).body.transfers.map((x: any) => x.id)).toEqual([first.body.transfer.id]);
    expect(await kinds(heir.token)).toContain('OWNERSHIP_TRANSFER_OFFERED');
    const cancelled = await api('DELETE', `${offers(venue.appId)}/${first.body.transfer.id}`, { token: venue.ownerToken });
    expect(cancelled.body.transfer.status).toBe('CANCELLED');
    expect((await api('GET', '/api/v1/me/ownership-transfers', { token: heir.token })).body.transfers).toEqual([]);
    expect((await api('POST', `/api/v1/me/ownership-transfers/${first.body.transfer.id}/accept`, { token: heir.token })).body.error).toBe('not_pending');

    const offer = (await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: heir.email, keep_role: 'co_owner' } })).body.transfer;
    // Nobody else can take it.
    expect((await api('POST', `/api/v1/me/ownership-transfers/${offer.id}/accept`, { token: stranger.token })).status).toBe(404);

    const accepted = await api('POST', `/api/v1/me/ownership-transfers/${offer.id}/accept`, { token: heir.token });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.transfer.status).toBe('ACCEPTED');

    // The heir owns the venue and its cabinet.
    expect((await me(heir.token)).role).toBe('restaurant');
    expect((await myVenues(heir.token)).find((v: any) => v.venue_id === venue.venueId)).toMatchObject({ role: 'owner', application_id: venue.appId });
    expect((await api('GET', `/api/v1/restaurant/applications/${venue.appId}`, { token: heir.token })).status).toBe(200);
    expect(await kinds(venue.ownerToken)).toContain('OWNERSHIP_TRANSFER_ACCEPTED');

    // The previous owner is a co-owner: the whole venue, but no longer the application or the hand-over.
    expect((await me(venue.ownerToken)).role).toBe('staff');
    const standing = (await myVenues(venue.ownerToken)).find((v: any) => v.venue_id === venue.venueId);
    expect(standing).toMatchObject({ role: 'staff', staff_role: { key: 'co_owner' } });
    expect(standing.permissions).toEqual(expect.arrayContaining(['venue.menu_edit', 'venue.roles_manage', 'venue.audit']));
    const dish = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu`, { token: venue.ownerToken, body: { category: t('Main'), name: t('Зама'), price: 50 } });
    expect(dish.status, JSON.stringify(dish.body)).toBe(200);
    expect((await api('GET', `/api/v1/restaurant/applications/${venue.appId}`, { token: venue.ownerToken })).status).toBe(403);
    expect((await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: stranger.email } })).status).toBe(403);
    const team = (await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/staff`, { token: heir.token })).body.staff;
    expect(team.find((m: any) => m.email === venue.ownerEmail)).toMatchObject({ role: 'co_owner', status: 'ACTIVE' });

    // The journal says who handed what to whom.
    const journal = (await api('GET', '/api/v1/restaurant/activity', { token: heir.token, query: { venue_id: venue.venueId, type: 'OWNERSHIP' } })).body.activity;
    expect(journal.map((e: any) => e.action)).toEqual(expect.arrayContaining(['OWNERSHIP_TRANSFERRED', 'OWNERSHIP_TRANSFER_CANCELLED', 'OWNERSHIP_TRANSFER_OFFERED']));
    expect(journal.find((e: any) => e.action === 'OWNERSHIP_TRANSFERRED').changes).toEqual([
      { field: 'owner', before: 'Owner Test', after: 'Test Guest' },
      { field: 'previous_owner_role', before: null, after: 'co_owner' },
    ]);
  });

  it('a declined offer changes nothing; an owner who leaves becomes a guest again', async () => {
    const venue = await publishedVenue();
    const other = await newGuest('declines');
    const declined = (await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: other.email } })).body.transfer;
    const res = await api('POST', `/api/v1/me/ownership-transfers/${declined.id}/decline`, { token: other.token });
    expect(res.body.transfer.status).toBe('DECLINED');
    expect((await me(other.token)).role).toBe('guest');
    expect(await kinds(venue.ownerToken)).toContain('OWNERSHIP_TRANSFER_DECLINED');

    const offer = (await api('POST', offers(venue.appId), { token: venue.ownerToken, body: { email: other.email } })).body.transfer;
    expect((await api('POST', `/api/v1/me/ownership-transfers/${offer.id}/accept`, { token: other.token })).status).toBe(200);
    expect((await me(venue.ownerToken)).role).toBe('guest');
    expect(await myVenues(venue.ownerToken)).toEqual([]);
    expect((await api('GET', offers(venue.appId), { token: other.token })).body.transfers.map((x: any) => x.status)).toEqual(['ACCEPTED', 'DECLINED']);
  });
});
