import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { EnvConfig } from '../config/env.schema';
import { RedisCacheAdapter } from './redis-cache.adapter';
import { RedisCallStateAdapter } from './redis-call-state.adapter';
import { RedisConcurrencyLimiterAdapter } from './redis-concurrency-limiter.adapter';
import { RedisHealthAdapter } from './redis-health.adapter';
import { RedisKeyBuilder } from './redis-key.builder';
import {
  CACHE_PORT,
  CALL_STATE_STORE_PORT,
  CONCURRENCY_LIMITER_PORT,
  REDIS_CLIENT,
} from './redis.tokens';

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const password = config.get('REDIS_PASSWORD', { infer: true });
        return new Redis({
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          password: password || undefined,
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          connectTimeout: 3000,
        });
      },
    },
    RedisKeyBuilder,
    RedisHealthAdapter,
    RedisCacheAdapter,
    RedisConcurrencyLimiterAdapter,
    RedisCallStateAdapter,
    {
      provide: CACHE_PORT,
      useExisting: RedisCacheAdapter,
    },
    {
      provide: CONCURRENCY_LIMITER_PORT,
      useExisting: RedisConcurrencyLimiterAdapter,
    },
    {
      provide: CALL_STATE_STORE_PORT,
      useExisting: RedisCallStateAdapter,
    },
  ],
  exports: [
    REDIS_CLIENT,
    RedisKeyBuilder,
    RedisHealthAdapter,
    RedisCacheAdapter,
    RedisConcurrencyLimiterAdapter,
    RedisCallStateAdapter,
    CACHE_PORT,
    CONCURRENCY_LIMITER_PORT,
    CALL_STATE_STORE_PORT,
  ],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status === 'end') {
      return;
    }
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}
