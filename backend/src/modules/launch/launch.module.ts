import { Module } from '@nestjs/common';
import { LaunchController } from './launch.controller.js';
import { LaunchRepository } from './launch.repository.js';
import { LaunchService } from './launch.service.js';

@Module({
  controllers: [LaunchController],
  providers: [LaunchRepository, LaunchService],
  exports: [LaunchService],
})
export class LaunchModule {}
