import { Module } from '@nestjs/common';
import { MediaStorageModule } from '../../integrations/storage/media-storage.js';
import { MenuStopJob } from './menu-stop.job.js';
import { MenuController } from './menu.controller.js';
import { MenuRepository } from './menu.repository.js';
import { MenuService } from './menu.service.js';

/** The venue menu in the cabinet and the staff panel: dishes, categories, order, stop list, photos. */
@Module({
  imports: [MediaStorageModule],
  controllers: [MenuController],
  providers: [MenuRepository, MenuService, MenuStopJob],
})
export class MenuModule {}
