import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Clock } from '../../core/time/time.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TableStateRepository } from '../table-state/table-state.repository.js';

/**
 * Every minute (BACKEND_TASKS №43): tables whose next booking became due (release_before_min before
 * it) turn RESERVED, and staff are told once when a walk-in must free a table for a booking.
 */
@Injectable()
export class TableReleaseJob {
  private readonly logger = new Logger(TableReleaseJob.name);

  constructor(
    private readonly tableState: TableStateRepository,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
  ) {}

  @Interval('table-release', 60_000)
  async tick(): Promise<void> {
    try {
      const now = this.clock.now();
      const due = await this.tableState.dueToReserve(now);
      if (due.length) await this.tableState.transaction((tx) => this.tableState.refresh(tx, due, now));
      for (const s of await this.tableState.releaseAlertsDue(now)) {
        // Claimed first, so two instances never alert twice.
        if (!(await this.tableState.markReleaseAlerted(s.id, now))) continue;
        const staff = await this.notifications.venueStaffRecipients(s.venueId);
        await this.notifications.send('TABLE_RELEASE_DUE', staff, { venueId: s.venueId, at: s.releaseBy });
      }
    } catch (error) {
      this.logger.error(`table release failed: ${String(error)}`);
    }
  }
}
