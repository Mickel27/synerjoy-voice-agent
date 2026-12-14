import { Module } from '@nestjs/common';
import { CheckReadinessUseCase } from '../../application/health/check-readiness.use-case';
import { RedisHealthAdapter } from '../cache/redis-health.adapter';
import { DatabaseHealthAdapter } from '../persistence/database-health.adapter';
import { HealthController } from './health.controller';

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: CheckReadinessUseCase,
      inject: [DatabaseHealthAdapter, RedisHealthAdapter],
      useFactory: (
        dbHealth: DatabaseHealthAdapter,
        redisHealth: RedisHealthAdapter,
      ) => new CheckReadinessUseCase([dbHealth, redisHealth]),
    },
  ],
})
export class HealthModule {}
