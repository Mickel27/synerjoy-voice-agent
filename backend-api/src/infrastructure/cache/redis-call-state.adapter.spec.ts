import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { ActiveCallState } from '../../domain/ports/call-state-store.port';
import { EnvConfig } from '../config/env.schema';
import { RedisCallStateAdapter } from './redis-call-state.adapter';
import { RedisKeyBuilder } from './redis-key.builder';

describe('RedisCallStateAdapter', () => {
  const redisMock = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  };

  const configMock = {
    get: jest.fn((key: string) => {
      if (key === 'REDIS_KEY_PREFIX') return 'synerjoy';
      if (key === 'CALL_STATE_TTL_SECONDS') return 3600;
      return undefined;
    }),
  } as unknown as ConfigService<EnvConfig, true>;

  const keyBuilder = new RedisKeyBuilder(configMock);
  const store = new RedisCallStateAdapter(
    redisMock as unknown as Redis,
    keyBuilder,
    configMock,
  );

  const sampleState: ActiveCallState = {
    callId: 'call-1',
    tenantId: 't-1',
    campaignId: 'camp-1',
    contactId: 'contact-1',
    status: 'queued',
    attempt: 0,
    updatedAt: '2026-12-09T18:00:00.000Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('persists call state with default TTL', async () => {
    await store.setState(sampleState);

    expect(redisMock.set).toHaveBeenCalledWith(
      'synerjoy:tenant:t-1:call-state:call-1',
      JSON.stringify(sampleState),
      'EX',
      3600,
    );
  });

  it('updates status on existing call state', async () => {
    redisMock.get.mockResolvedValue(JSON.stringify(sampleState));

    const updated = await store.updateStatus('t-1', 'call-1', 'dialing', {
      attempt: 1,
      roomName: 'room-123',
    });

    expect(updated?.status).toBe('dialing');
    expect(updated?.attempt).toBe(1);
    expect(updated?.roomName).toBe('room-123');
    expect(redisMock.set).toHaveBeenCalledTimes(1);
  });

  it('returns null when updating a non-existent call state', async () => {
    redisMock.get.mockResolvedValue(null);

    const updated = await store.updateStatus('t-1', 'missing', 'dialing');
    expect(updated).toBeNull();
  });

  it('acquires idempotency key atomically using SET NX EX', async () => {
    redisMock.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

    const first = await store.acquireIdempotencyKey('t-1', 'enqueue:call-1', 600);
    const second = await store.acquireIdempotencyKey('t-1', 'enqueue:call-1', 600);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(redisMock.set).toHaveBeenCalledWith(
      'synerjoy:tenant:t-1:idempotency:enqueue:call-1',
      '1',
      'EX',
      600,
      'NX',
    );
  });
});
