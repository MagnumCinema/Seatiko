import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { HttpException } from '@nestjs/common';
import { conflict, tooManyRequests, unavailable } from '../errors/domain-error.js';
import { HttpErrorFilter } from './http-error.filter.js';

vi.mock('@sentry/nestjs', () => ({ captureException: vi.fn() }));

function run(exception: unknown, headers: Record<string, string> = {}) {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn((name: string, value: string) => (headers[name] = value)),
    getHeader: (name: string) => headers[name],
  };
  const host = { switchToHttp: () => ({ getResponse: () => res }) } as unknown as ArgumentsHost;
  new HttpErrorFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0], ...(res.setHeader.mock.calls.length ? { headers } : {}) };
}

describe('HttpErrorFilter', () => {
  beforeEach(() => vi.mocked(Sentry.captureException).mockClear());

  it('domain errors keep their code, status and extra fields', () => {
    expect(run(conflict('active_reservation_exists', { message: 'one booking at a time' }))).toEqual({
      status: 409,
      body: { error: 'active_reservation_exists', message: 'one booking at a time' },
    });
  });

  it('Nest HTTP errors become codes', () => {
    expect(run(new NotFoundException('Cannot GET /x'))).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(run(new BadRequestException({ error: 'invalid_guests' }))).toEqual({ status: 400, body: { error: 'invalid_guests' } });
  });

  it('429: Retry-After header and retry_after in the body', () => {
    expect(run(tooManyRequests('too_many_attempts', 299.2))).toEqual({ status: 429, body: { error: 'too_many_attempts', retry_after: 300 }, headers: { 'Retry-After': '300' } });
    // The rate limiter sets the header itself before throwing.
    expect(run(new HttpException('ThrottlerException: Too Many Requests', 429), { 'Retry-After': '42' }).body).toEqual({ error: 'rate_limited', retry_after: 42 });
  });

  it('hides unexpected errors', () => {
    expect(run(new Error('db password is hunter2'))).toEqual({ status: 500, body: { error: 'internal_error' } });
  });

  it('reports only unexpected errors to Sentry', () => {
    run(conflict('active_reservation_exists'));
    run(unavailable('crm_unavailable'));
    run(new NotFoundException());
    run(new BadRequestException({ error: 'invalid_guests' }));
    expect(Sentry.captureException).not.toHaveBeenCalled();

    const boom = new Error('boom');
    run(boom);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Sentry.captureException).mock.calls[0][0]).toBe(boom);
  });
});
