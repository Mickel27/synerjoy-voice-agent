import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import {
  ConcurrencyAcquireResult,
  ConcurrencyLimiterPort,
  ConcurrencyScope,
} from '../../domain/ports/concurrency-limiter.port';
import { RedisKeyBuilder } from './redis-key.builder';
import { REDIS_CLIENT } from './redis.tokens';

const DEFAULT_LEASE_TTL_SECONDS = 600;

/**
 * Script Lua atómico para semáforo basado en Sorted Set (ZSET).
 * 1. Purga leases expirados (score <= nowMs).
 * 2. Si el conteo activo < limit, inserta el nuevo leaseId con score = expiresAtMs
 *    y refresca el EXPIRE de la clave como red de seguridad.
 * 3. Retorna { acquired (0|1), currentCount }.
 */
const ACQUIRE_LEASE_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local expiresAtMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local leaseId = ARGV[4]
local keyTtlSec = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs)
local current = redis.call('ZCARD', key)
if current < limit then
  redis.call('ZADD', key, expiresAtMs, leaseId)
  redis.call('EXPIRE', key, keyTtlSec)
  return {1, current + 1}
end
return {0, current}
`;

const COUNT_ACTIVE_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs)
return redis.call('ZCARD', key)
`;

@Injectable()
export class RedisConcurrencyLimiterAdapter implements ConcurrencyLimiterPort {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly keys: RedisKeyBuilder,
  ) {}

  async acquire(
    scope: ConcurrencyScope,
    limit: number,
    ttlSeconds = DEFAULT_LEASE_TTL_SECONDS,
  ): Promise<ConcurrencyAcquireResult> {
    if (limit <= 0) {
      throw new Error('Concurrency limit must be greater than 0');
    }
    if (ttlSeconds <= 0) {
      throw new Error('Lease TTL must be greater than 0');
    }

    const redisKey = this.keys.forTenant(
      scope.tenantId,
      'concurrency',
      scope.resource,
    );
    const nowMs = Date.now();
    const expiresAtMs = nowMs + ttlSeconds * 1000;
    const leaseId = randomUUID();
    const keyTtlSec = Math.max(ttlSeconds + 60, 60);

    const [acquiredFlag, currentCount] = (await this.redis.eval(
      ACQUIRE_LEASE_LUA,
      1,
      redisKey,
      String(nowMs),
      String(expiresAtMs),
      String(limit),
      leaseId,
      String(keyTtlSec),
    )) as [number, number];

    if (acquiredFlag === 1) {
      return {
        acquired: true,
        currentCount,
        limit,
        leaseId,
      };
    }

    return {
      acquired: false,
      currentCount,
      limit,
    };
  }

  async release(scope: ConcurrencyScope, leaseId: string): Promise<boolean> {
    const redisKey = this.keys.forTenant(
      scope.tenantId,
      'concurrency',
      scope.resource,
    );
    const removed = await this.redis.zrem(redisKey, leaseId);
    return removed === 1;
  }

  async getActiveCount(scope: ConcurrencyScope): Promise<number> {
    const redisKey = this.keys.forTenant(
      scope.tenantId,
      'concurrency',
      scope.resource,
    );
    const count = (await this.redis.eval(
      COUNT_ACTIVE_LUA,
      1,
      redisKey,
      String(Date.now()),
    )) as number;
    return Number(count);
  }
}
