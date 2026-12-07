import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import {
  DependencyHealth,
  HealthCheckerPort,
} from '../../domain/ports/health-checker.port';
import { PG_POOL } from './database.tokens';

@Injectable()
export class DatabaseHealthAdapter
  implements HealthCheckerPort, OnApplicationShutdown
{
  readonly dependencyName = 'postgres-pgvector';

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async check(): Promise<DependencyHealth> {
    const start = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return {
        name: this.dependencyName,
        status: 'up',
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        name: this.dependencyName,
        status: 'down',
        latencyMs: Date.now() - start,
        error: error instanceof Error ? error.message : 'Unknown database error',
      };
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
