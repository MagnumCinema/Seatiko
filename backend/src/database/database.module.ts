import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { Env } from '../config/env.schema.js';
import { DatabaseBootstrap } from './database-bootstrap.service.js';
import { attachPoolErrorHandler, pgPoolOptions } from './pg-pool-options.js';
import * as schema from './schema/index.js';

/** Typed database handle; inject with @InjectDrizzle(). `$client` is its pg pool. */
export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

/** PostgreSQL through Drizzle (@nestjs/drizzle), one pool per app instance; migrates on start. */
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const db = drizzle({
          connection: pgPoolOptions(config.get('DATABASE_URL', { infer: true })),
          schema,
          casing: 'snake_case',
        });
        attachPoolErrorHandler(db.$client);
        return { db };
      },
    }),
  ],
  providers: [DatabaseBootstrap],
})
export class DatabaseModule {}
