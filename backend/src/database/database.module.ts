import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { Env } from '../config/env.schema.js';
import { DatabaseBootstrap } from './database-bootstrap.service.js';
import * as schema from './schema/index.js';

/** Typed database handle; inject with @InjectDrizzle(). `$client` is its pg pool. */
export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

/** PostgreSQL through Drizzle (@nestjs/drizzle), one pool per app instance; migrates on start. */
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        db: drizzle({
          connection: {
            connectionString: config.get('DATABASE_URL', { infer: true }),
            max: process.env.VERCEL ? 3 : 10,
            // A starved pool answers with an error after 10 s instead of hanging until the platform kills the request.
            connectionTimeoutMillis: 10_000,
          },
          schema,
          casing: 'snake_case',
        }),
      }),
    }),
  ],
  providers: [DatabaseBootstrap],
})
export class DatabaseModule {}
