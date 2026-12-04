// Verifies the identity tokens Sign in with Apple hands the site (Sign in with Apple JS,
// popup mode) and the apps: signature against Apple's published keys, issuer, audience
// (our Services ID / bundle IDs) and expiry. No client secret involved.
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwksClient, JwtError, JwtVerifier } from '@nestjs/authentication';
import type { Env } from '../../config/env.schema.js';
import { DomainError, unauthorized, unavailable } from '../../core/errors/domain-error.js';

/** What the API takes from a verified Apple identity token. */
export type AppleAccount = {
  /** Apple's id for the person in our team: stable, never reused. */
  subject: string;
  /** May be empty (the person shared no email) or a private relay address. */
  email: string;
  /** Apple marks the addresses it confirmed (relay addresses included). */
  emailVerified: boolean;
  /** An @privaterelay.appleid.com address that forwards to the person. */
  privateEmail: boolean;
};

export const APPLE_ISSUER = 'https://appleid.apple.com';

/** Apple sends booleans in its tokens as true or "true". */
const yes = (v: unknown) => v === true || v === 'true';

@Injectable()
export class AppleIdTokenVerifier {
  private readonly logger = new Logger(AppleIdTokenVerifier.name);
  private readonly clientIds: string[];
  private readonly verifier?: JwtVerifier;

  constructor(config: ConfigService<Env, true>) {
    this.clientIds = config.get('APPLE_CLIENT_IDS', { infer: true });
    if (this.clientIds.length)
      this.verifier = new JwtVerifier({
        jwks: new JwksClient(config.get('APPLE_JWKS_URL', { infer: true })),
        issuer: APPLE_ISSUER,
        // Tokens Apple issued to any other site or app are refused.
        audience: this.clientIds,
        required: ['exp', 'sub'],
        clockTolerance: '30s',
      });
  }

  /** Whether Apple sign-in is configured (APPLE_CLIENT_IDS). */
  get enabled(): boolean {
    return this.clientIds.length > 0;
  }

  /** The Services ID the site's button signs in with (the first of APPLE_CLIENT_IDS). */
  get webClientId(): string {
    return this.clientIds[0] ?? '';
  }

  /**
   * 401 invalid_apple_token for a bad token; 503 when Apple's keys are unreachable.
   * With `nonce`, the token must carry it: the site makes one per sign-in, so a token
   * copied from another sign-in is refused.
   */
  async verify(idToken: string, nonce?: string): Promise<AppleAccount> {
    if (!this.verifier) throw unavailable('apple_signin_disabled');
    try {
      const claims = await this.verifier.verify(idToken);
      if (nonce !== undefined && claims.nonce !== nonce) throw unauthorized('invalid_apple_token');
      const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
      return {
        subject: claims.sub!,
        email,
        emailVerified: Boolean(email) && yes(claims.email_verified),
        privateEmail: Boolean(email) && yes(claims.is_private_email),
      };
    } catch (error) {
      if (error instanceof JwtError) throw unauthorized('invalid_apple_token');
      if (error instanceof DomainError) throw error;
      // Apple's keys could not be fetched: not the client's fault, worth retrying.
      this.logger.error('Apple identity token verification failed', error);
      throw unavailable('apple_unavailable');
    }
  }
}
