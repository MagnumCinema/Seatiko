import type { PaymentProvider, ProviderCapabilities } from './domain/payment-provider.js';
import { VenuePaymentProvider } from './providers/venue.provider.js';

/**
 * Adapters PAYMENTS_PROVIDER may name. Connecting a bank = one line here plus its adapter and env vars
 * (docs/PAYMENTS.md), e.g. `maib: (env) => new MaibPaymentProvider({ apiUrl: env.MAIB_API_URL, … })`.
 */
export const PAYMENT_PROVIDERS: Record<string, (env: NodeJS.ProcessEnv) => PaymentProvider> = {
  venue: () => new VenuePaymentProvider(),
};

/** The providers in use: `online` charges cards (or is the venue one when none is connected); `venue` records payment at the venue. */
export class PaymentProviders {
  readonly venue: PaymentProvider;

  constructor(readonly online: PaymentProvider) {
    this.venue = online.id === 'venue' ? online : new VenuePaymentProvider();
  }

  /** PAYMENTS_PROVIDER (default venue); an unknown name stops the start instead of silently taking no payments. */
  static fromEnv(name: string, env: NodeJS.ProcessEnv = process.env): PaymentProviders {
    const id = (name || 'venue').trim().toLowerCase();
    const make = PAYMENT_PROVIDERS[id];
    if (!make) throw new Error(`PAYMENTS_PROVIDER=${id} has no adapter; known: ${Object.keys(PAYMENT_PROVIDERS).join(', ')}`);
    return new PaymentProviders(make(env));
  }

  /** The adapter a stored payment belongs to; undefined for one no longer configured. */
  get(id: string): PaymentProvider | undefined {
    if (id === this.online.id) return this.online;
    if (id === this.venue.id) return this.venue;
    return undefined;
  }

  get capabilities(): ProviderCapabilities {
    return this.online.capabilities;
  }
}
