import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { CachePort } from '../../domain/ports/cache.port';
import { RedisKeyBuilder } from './redis-key.builder';
import { REDIS_CLIENT } from './redis.tokens';

const DEFAULT_CACHE_TTL_SECONDS = 300;

@Injectable()
export class RedisCacheAdapter implements CachePort {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly keys: RedisKeyBuilder,
  ) {}

  async get<T>(tenantId: string, key: string): Promise<T | null> {
    const redisKey = this.keys.forTenant(tenantId, 'cache', key);
    const raw = await this.redis.get(redisKey);
    if (raw === null) {
      return null;
    }
    return JSON.parse(raw) as T;
  }

  async set<T>(
    tenantId: string,
    key: string,
    value: T,
    ttlSeconds = DEFAULT_CACHE_TTL_SECONDS,
  ): Promise<void> {
    const redisKey = this.keys.forTenant(tenantId, 'cache', key);
    const serialized = JSON.stringify(value);
    if (ttlSeconds > 0) {
      await this.redis.set(redisKey, serialized, 'EX', ttlSeconds);
      return;
    }
    await this.redis.set(redisKey, serialized);
  }

  async delete(tenantId: string, key: string): Promise<void> {
    const redisKey = this.keys.forTenant(tenantId, 'cache', key);
    await this.redis.del(redisKey);
  }

  async exists(tenantId: string, key: string): Promise<boolean> {
    const redisKey = this.keys.forTenant(tenantId, 'cache', key);
    const result = await this.redis.exists(redisKey);
    return result === 1;
  }
}
