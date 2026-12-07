import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { EnvConfig } from '../config/env.schema';
import { DatabaseHealthAdapter } from './database-health.adapter';
import { DRIZZLE_DB, PG_POOL } from './database.tokens';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        return new Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          connectionTimeoutMillis: 3000,
        });
      },
    },
    {
      provide: DRIZZLE_DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => drizzle(pool),
    },
    DatabaseHealthAdapter,
  ],
  exports: [PG_POOL, DRIZZLE_DB, DatabaseHealthAdapter],
})
export class DatabaseModule {}
