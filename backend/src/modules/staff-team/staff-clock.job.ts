import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { StaffTeamService } from './staff-team.service.js';

/** Every minute: forgotten clock-outs close at planned end + grace (BACKEND_TASKS №44). */
@Injectable()
export class StaffClockJob {
  private readonly logger = new Logger(StaffClockJob.name);

  constructor(private readonly team: StaffTeamService) {}

  @Interval('staff-clock-auto-close', 60_000)
  async tick(): Promise<void> {
    try {
      const closed = await this.team.autoCloseForgotten();
      if (closed) this.logger.log(`auto-closed ${closed} forgotten clock-out(s)`);
    } catch (error) {
      this.logger.error(`staff clock auto-close failed: ${String(error)}`);
    }
  }
}
