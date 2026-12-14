import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import {
  ActiveCallState,
  CallLiveStatus,
  CallStateStorePort,
} from '../../domain/ports/call-state-store.port';
import { EnvConfig } from '../config/env.schema';
import { RedisKeyBuilder } from './redis-key.builder';
import { REDIS_CLIENT } from './redis.tokens';

const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 86400;

@Injectable()
export class RedisCallStateAdapter implements CallStateStorePort {
  private readonly defaultStateTtlSeconds: number;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly keys: RedisKeyBuilder,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.defaultStateTtlSeconds = config.get('CALL_STATE_TTL_SECONDS', {
      infer: true,
    });
  }

  async setState(state: ActiveCallState, ttlSeconds?: number): Promise<void> {
    const redisKey = this.keys.forTenant(
      state.tenantId,
      'call-state',
      state.callId,
    );
    const ttl = ttlSeconds ?? this.defaultStateTtlSeconds;
    await this.redis.set(redisKey, JSON.stringify(state), 'EX', ttl);
  }

  async getState(
    tenantId: string,
    callId: string,
  ): Promise<ActiveCallState | null> {
    const redisKey = this.keys.forTenant(tenantId, 'call-state', callId);
    const raw = await this.redis.get(redisKey);
    if (raw === null) {
      return null;
    }
    return JSON.parse(raw) as ActiveCallState;
  }

  async updateStatus(
    tenantId: string,
    callId: string,
    status: CallLiveStatus,
    patch?: Partial<Omit<ActiveCallState, 'callId' | 'tenantId' | 'status'>>,
    ttlSeconds?: number,
  ): Promise<ActiveCallState | null> {
    const existing = await this.getState(tenantId, callId);
    if (!existing) {
      return null;
    }

    const updated: ActiveCallState = {
      ...existing,
      ...patch,
      status,
      updatedAt: new Date().toISOString(),
    };

    await this.setState(updated, ttlSeconds);
    return updated;
  }

  async deleteState(tenantId: string, callId: string): Promise<void> {
    const redisKey = this.keys.forTenant(tenantId, 'call-state', callId);
    await this.redis.del(redisKey);
  }

  async acquireIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    ttlSeconds = DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  ): Promise<boolean> {
    const redisKey = this.keys.forTenant(
      tenantId,
      'idempotency',
      idempotencyKey,
    );
    const result = await this.redis.set(
      redisKey,
      '1',
      'EX',
      ttlSeconds,
      'NX',
    );
    return result === 'OK';
  }
}
