import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import {
  ActiveCallState,
  CallLiveStatus,
  CallStateStorePort,
  ConcurrencyAcquireResult,
  ConcurrencyLimiterPort,
  ConcurrencyScope,
  RateLimiterPort,
  RoomCallReference,
} from '../domain/ports';

const DEFAULT_LEASE_TTL_SECONDS = 600;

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

const CONSUME_CPS_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local ttlSec = tonumber(ARGV[2])

local current = tonumber(redis.call('GET', key) or '0')
if current < limit then
  local updated = redis.call('INCR', key)
  if updated == 1 then
    redis.call('EXPIRE', key, ttlSec)
  end
  return {1, updated}
end
return {0, current}
`;

export class DialerRedisKeyBuilder {
  constructor(private readonly prefix: string) {}

  forTenant(tenantId: string, namespace: string, ...segments: string[]): string {
    const cleanSegments = segments
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return [
      this.prefix,
      'tenant',
      tenantId.trim(),
      namespace.trim(),
      ...cleanSegments,
    ].join(':');
  }

  forGlobal(namespace: string, ...segments: string[]): string {
    const cleanSegments = segments
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return [this.prefix, namespace.trim(), ...cleanSegments].join(':');
  }
}

export class RedisConcurrencyLimiter implements ConcurrencyLimiterPort {
  constructor(
    private readonly redis: Redis,
    private readonly keys: DialerRedisKeyBuilder,
  ) {}

  async acquire(
    scope: ConcurrencyScope,
    limit: number,
    ttlSeconds = DEFAULT_LEASE_TTL_SECONDS,
  ): Promise<ConcurrencyAcquireResult> {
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
      return { acquired: true, currentCount, limit, leaseId };
    }
    return { acquired: false, currentCount, limit };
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
}

export class RedisCpsRateLimiter implements RateLimiterPort {
  constructor(
    private readonly redis: Redis,
    private readonly keys: DialerRedisKeyBuilder,
  ) {}

  async consumeSlot(
    tenantId: string,
    campaignId: string,
    maxCallsPerSecond: number,
  ): Promise<{ allowed: boolean; currentCps: number; limit: number }> {
    const limit = Math.max(1, Math.floor(maxCallsPerSecond));
    const epochSecond = Math.floor(Date.now() / 1000);
    const redisKey = this.keys.forTenant(
      tenantId,
      'cps',
      `campaign:${campaignId}:${epochSecond}`,
    );

    const [allowedFlag, currentCps] = (await this.redis.eval(
      CONSUME_CPS_LUA,
      1,
      redisKey,
      String(limit),
      '2',
    )) as [number, number];

    return {
      allowed: allowedFlag === 1,
      currentCps: Number(currentCps),
      limit,
    };
  }
}

export class RedisCallStateStore implements CallStateStorePort {
  constructor(
    private readonly redis: Redis,
    private readonly keys: DialerRedisKeyBuilder,
    private readonly defaultTtlSeconds: number,
  ) {}

  async updateStatus(
    tenantId: string,
    callId: string,
    status: CallLiveStatus,
    patch?: Partial<Omit<ActiveCallState, 'callId' | 'tenantId' | 'status'>>,
  ): Promise<ActiveCallState | null> {
    const redisKey = this.keys.forTenant(tenantId, 'call-state', callId);
    const raw = await this.redis.get(redisKey);
    const nowIso = new Date().toISOString();
    const existing: ActiveCallState = raw
      ? (JSON.parse(raw) as ActiveCallState)
      : {
          callId,
          tenantId,
          campaignId: patch?.campaignId ?? 'unknown',
          contactId: patch?.contactId ?? 'unknown',
          status,
          attempt: 0,
          updatedAt: nowIso,
        };

    const previousStatus = raw ? existing.status : null;
    const transitions = Array.isArray(existing.transitions)
      ? [...existing.transitions]
      : [];
    if (previousStatus !== status) {
      transitions.push({
        from: previousStatus,
        to: status,
        at: nowIso,
        source: 'dialer',
        reason: patch?.metadata?.blockReason ?? patch?.error ?? status,
      });
    }

    const mergedMetadata =
      existing.metadata || patch?.metadata
        ? {
            ...(existing.metadata ?? {}),
            ...(patch?.metadata ?? {}),
          }
        : undefined;

    const updated: ActiveCallState = {
      ...existing,
      ...patch,
      ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
      transitions: transitions.slice(-20),
      status,
      updatedAt: nowIso,
    };

    await this.redis.set(
      redisKey,
      JSON.stringify(updated),
      'EX',
      this.defaultTtlSeconds,
    );
    return updated;
  }

  async setRoomReference(
    roomName: string,
    ref: RoomCallReference,
    ttlSeconds?: number,
  ): Promise<void> {
    const redisKey = this.keys.forGlobal('room-call-ref', roomName);
    const ttl = ttlSeconds ?? this.defaultTtlSeconds;
    await this.redis.set(redisKey, JSON.stringify(ref), 'EX', ttl);
  }
}
