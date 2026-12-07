import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import {
  DependencyHealth,
  HealthCheckerPort,
} from '../../domain/ports/health-checker.port';
import { REDIS_CLIENT } from './redis.tokens';

@Injectable()
export class RedisHealthAdapter
  implements HealthCheckerPort, OnApplicationShutdown
{
  readonly dependencyName = 'redis';

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async check(): Promise<DependencyHealth> {
    const start = Date.now();
    try {
      const pong = await this.redis.ping();
      return {
        name: this.dependencyName,
        status: pong === 'PONG' ? 'up' : 'down',
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        name: this.dependencyName,
        status: 'down',
        latencyMs: Date.now() - start,
        error: error instanceof Error ? error.message : 'Unknown redis error',
      };
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
  }
}
