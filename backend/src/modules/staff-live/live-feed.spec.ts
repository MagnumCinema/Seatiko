import { describe, expect, it } from 'vitest';
import { parseLiveEvent } from './live-feed.service.js';

describe('parseLiveEvent', () => {
  it('reads what the database trigger sends', () => {
    expect(parseLiveEvent('{"venue_id":"v1","kind":"call","id":"c1","op":"insert","status":"PENDING"}')).toEqual({ kind: 'call', venue_id: 'v1', id: 'c1', op: 'insert', status: 'PENDING' });
    expect(parseLiveEvent('{"venue_id":"v1","kind":"order","id":"o1","op":"update","status":null}')).toEqual({ kind: 'order', venue_id: 'v1', id: 'o1', op: 'update', status: '' });
    expect(parseLiveEvent('{"venue_id":"v1","kind":"table","id":"t1","op":"truncate"}')).toMatchObject({ op: 'update' });
  });

  it('drops anything unexpected', () => {
    expect(parseLiveEvent(undefined)).toBeUndefined();
    expect(parseLiveEvent('not json')).toBeUndefined();
    expect(parseLiveEvent('{"venue_id":"v1","kind":"user","id":"u1"}')).toBeUndefined();
    expect(parseLiveEvent('{"kind":"call","id":"c1"}')).toBeUndefined();
  });
});
