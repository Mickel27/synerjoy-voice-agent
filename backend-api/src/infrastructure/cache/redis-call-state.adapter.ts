import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import {
  ActiveCallState,
  CallLiveStatus,
  CallStateStorePort,
  RoomCallReference,
  UpdateCallStatusOptions,
} from '../../domain/ports/call-state-store.port';
import {
  appendCallTransition,
  evaluateCallStateTransition,
} from '../../domain/telephony/call-state-machine.policy';
import { EnvConfig } from '../config/env.schema';
import { RedisKeyBuilder } from './redis-key.builder';
import { REDIS_CLIENT } from './redis.tokens';

const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 86400;

@Injectable()
export class RedisCallStateAdapter implements CallStateStorePort {
  private readonly logger = new Logger(RedisCallStateAdapter.name);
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
    optionsOrTtl?: number | UpdateCallStatusOptions,
  ): Promise<ActiveCallState | null> {
    const existing = await this.getState(tenantId, callId);
    if (!existing) {
      return null;
    }

    const options: UpdateCallStatusOptions =
      typeof optionsOrTtl === 'number'
        ? { ttlSeconds: optionsOrTtl }
        : (optionsOrTtl ?? {});

    const decision = evaluateCallStateTransition(
      existing.status,
      status,
      options.source,
    );
    if (!decision.allowed) {
      this.logger.warn(
        `Ignored call state transition callId=${callId} tenant=${tenantId} from=${existing.status} to=${status} source=${options.source ?? 'unknown'} reason=${decision.reason}`,
      );
      return existing;
    }

    const nowIso = new Date().toISOString();
    const mergedMetadata =
      existing.metadata || patch?.metadata
        ? {
            ...(existing.metadata ?? {}),
            ...(patch?.metadata ?? {}),
          }
        : undefined;

    const transitions =
      existing.status !== status
        ? appendCallTransition(existing.transitions, {
            from: existing.status,
            to: status,
            at: nowIso,
            source: options.source,
            reason: options.reason ?? decision.reason,
          })
        : existing.transitions;

    const updated: ActiveCallState = {
      ...existing,
      ...patch,
      ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
      ...(transitions !== undefined ? { transitions } : {}),
      status,
      updatedAt: nowIso,
    };

    await this.setState(updated, options.ttlSeconds);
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

  async setRoomReference(
    roomName: string,
    ref: RoomCallReference,
    ttlSeconds?: number,
  ): Promise<void> {
    const redisKey = this.keys.forGlobal('room-call-ref', roomName);
    const ttl = ttlSeconds ?? this.defaultStateTtlSeconds;
    await this.redis.set(redisKey, JSON.stringify(ref), 'EX', ttl);
  }

  async getRoomReference(roomName: string): Promise<RoomCallReference | null> {
    const redisKey = this.keys.forGlobal('room-call-ref', roomName);
    const raw = await this.redis.get(redisKey);
    if (raw === null) {
      return null;
    }
    return JSON.parse(raw) as RoomCallReference;
  }
}
