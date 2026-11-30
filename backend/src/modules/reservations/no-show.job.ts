import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Clock } from '../../core/time/time.js';
import { CLEANING_MINUTES, TableStateRepository } from '../table-state/table-state.repository.js';
import { ReservationsService } from './reservations.service.js';

/**
 * Every minute: bookings whose guest never came become no-shows (their tables free up), and tables
 * cleaned longer than CLEANING_MINUTES ago become free again (APP_LOGIC §6).
 */
@Injectable()
export class NoShowJob {
  private readonly logger = new Logger(NoShowJob.name);

  constructor(
    private readonly reservations: ReservationsService,
    private readonly tableState: TableStateRepository,
    private readonly clock: Clock,
  ) {}

  @Interval('no-show', 60_000)
  async tick(): Promise<void> {
    try {
      const marked = await this.reservations.sweepNoShows();
      if (marked) this.logger.log(`no-show: ${marked} booking(s)`);
      const now = this.clock.now();
      const cleaned = await this.tableState.cleaningDone(new Date(now.getTime() - CLEANING_MINUTES * 60_000));
      if (cleaned.length) await this.tableState.transaction((tx) => this.tableState.refresh(tx, cleaned, now));
    } catch (error) {
      this.logger.error(`no-show sweep failed: ${String(error)}`);
    }
  }
}
