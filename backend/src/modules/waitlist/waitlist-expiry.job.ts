import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { WaitlistService } from './waitlist.service.js';

/** Every minute: waitlist calls nobody answered within the venue's call time expire (BACKEND_TASKS №56). */
@Injectable()
export class WaitlistExpiryJob {
  private readonly logger = new Logger(WaitlistExpiryJob.name);

  constructor(private readonly waitlist: WaitlistService) {}

  @Interval('waitlist-expiry', 60_000)
  async tick(): Promise<void> {
    try {
      const expired = await this.waitlist.expireCalls();
      if (expired) this.logger.log(`waitlist: ${expired} call(s) expired`);
    } catch (error) {
      this.logger.error(`waitlist expiry failed: ${String(error)}`);
    }
  }
}
