import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { MenuService } from './menu.service.js';

/** Every minute: dishes stopped until a time that has come return to the menu (BACKEND_TASKS №48). */
@Injectable()
export class MenuStopJob {
  private readonly logger = new Logger(MenuStopJob.name);

  constructor(private readonly menu: MenuService) {}

  @Interval('menu-stop-return', 60_000)
  async tick(): Promise<void> {
    try {
      const resumed = await this.menu.resumeDue();
      if (resumed) this.logger.log(`stop list: ${resumed} dish(es) back on the menu`);
    } catch (error) {
      this.logger.error(`stop list return failed: ${String(error)}`);
    }
  }
}
