import { likePattern, pageInfo, parseEnumFilter, parseListQuery } from './list-query.js';

describe('admin list query (BACKEND_TASKS №75)', () => {
  it('reads q, limit and cursor', () => {
    expect(parseListQuery({ q: '  oliva ', limit: '20', cursor: '40' })).toEqual({ q: 'oliva', limit: 20, offset: 40 });
    expect(parseListQuery({})).toEqual({ q: '', limit: undefined, offset: 0 });
  });

  it('refuses bad limits, cursors and repeated keys', () => {
    expect(() => parseListQuery({ limit: '0' })).toThrow('invalid_limit');
    expect(() => parseListQuery({ limit: '201' })).toThrow('invalid_limit');
    expect(() => parseListQuery({ limit: '5x' })).toThrow('invalid_limit');
    expect(() => parseListQuery({ cursor: '-1' })).toThrow('invalid_cursor');
    expect(() => parseListQuery({ q: ['a', 'b'] })).toThrow('invalid_q');
  });

  it('matches enum filters case-insensitively, several separated by commas', () => {
    const statuses = ['PENDING', 'CONFIRMED', 'CANCELLED'] as const;
    expect(parseEnumFilter({ status: 'pending, Confirmed,pending' }, 'status', statuses)).toEqual(['PENDING', 'CONFIRMED']);
    expect(parseEnumFilter({}, 'status', statuses)).toEqual([]);
    expect(() => parseEnumFilter({ status: 'LOST' }, 'status', statuses)).toThrow('invalid_status');
  });

  it('gives the next cursor only while rows are left', () => {
    expect(pageInfo(45, { q: '', limit: 20, offset: 0 }, 20)).toEqual({ total: 45, next_cursor: '20' });
    expect(pageInfo(45, { q: '', limit: 20, offset: 40 }, 5)).toEqual({ total: 45, next_cursor: null });
    expect(pageInfo(45, { q: '', offset: 0 }, 45)).toEqual({ total: 45, next_cursor: null });
    expect(pageInfo(3, { q: '', limit: 20, offset: 60 }, 0)).toEqual({ total: 3, next_cursor: null });
  });

  it('escapes LIKE wildcards in the search', () => {
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});
