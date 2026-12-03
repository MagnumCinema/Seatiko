import { HttpStatus } from '@nestjs/common';

/**
 * A business error with the stable code clients see as {"error": "<code>"}.
 * Services throw these; the HTTP filter turns them into responses, same codes as the Go API.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: HttpStatus,
    /** Extra fields merged into the body, e.g. a human message. */
    readonly extra?: Record<string, unknown>,
    /** Response headers, e.g. Retry-After. */
    readonly headers?: Record<string, string>,
  ) {
    super(code);
    this.name = 'DomainError';
  }
}

export const badRequest = (code = 'bad_request', extra?: Record<string, unknown>) => new DomainError(code, HttpStatus.BAD_REQUEST, extra);
export const unauthorized = (code = 'auth_required') => new DomainError(code, HttpStatus.UNAUTHORIZED);
export const forbidden = (code = 'forbidden') => new DomainError(code, HttpStatus.FORBIDDEN);
export const notFound = (code = 'not_found') => new DomainError(code, HttpStatus.NOT_FOUND);
export const conflict = (code = 'conflict', extra?: Record<string, unknown>) => new DomainError(code, HttpStatus.CONFLICT, extra);
export const unavailable = (code: string) => new DomainError(code, HttpStatus.SERVICE_UNAVAILABLE);
/** 429 with how long to wait: Retry-After header and `retry_after` (seconds) in the body. */
export const tooManyRequests = (code: string, retryAfterSeconds: number) => {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return new DomainError(code, HttpStatus.TOO_MANY_REQUESTS, { retry_after: seconds }, { 'Retry-After': String(seconds) });
};

/** SQLSTATE of a Postgres error, also when Drizzle wraps it (error.cause). */
export function pgCode(error: unknown): string | undefined {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  const code = typeof e?.code === 'string' ? e.code : e?.cause?.code;
  return typeof code === 'string' ? code : undefined;
}
