import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { EnvConfig } from '../config/env.schema';
import { RedisConcurrencyLimiterAdapter } from './redis-concurrency-limiter.adapter';
import { RedisKeyBuilder } from './redis-key.builder';

describe('RedisConcurrencyLimiterAdapter', () => {
  const redisMock = {
    eval: jest.fn(),
    zrem: jest.fn(),
  };

  const configMock = {
    get: jest.fn().mockReturnValue('synerjoy'),
  } as unknown as ConfigService<EnvConfig, true>;

  const keyBuilder = new RedisKeyBuilder(configMock);
  const limiter = new RedisConcurrencyLimiterAdapter(
    redisMock as unknown as Redis,
    keyBuilder,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('acquires a lease when current count is below limit', async () => {
    redisMock.eval.mockResolvedValue([1, 2]);

    const result = await limiter.acquire(
      { tenantId: 't-1', resource: 'campaign:c-1:calls' },
      5,
      300,
    );

    expect(result.acquired).toBe(true);
    expect(result.currentCount).toBe(2);
    expect(result.limit).toBe(5);
    expect(result.leaseId).toBeDefined();
    expect(redisMock.eval).toHaveBeenCalledWith(
      expect.stringContaining('ZREMRANGEBYSCORE'),
      1,
      'synerjoy:tenant:t-1:concurrency:campaign:c-1:calls',
      expect.any(String),
      expect.any(String),
      '5',
      result.leaseId,
      '360',
    );
  });

  it('rejects acquisition when concurrency limit is reached', async () => {
    redisMock.eval.mockResolvedValue([0, 5]);

    const result = await limiter.acquire(
      { tenantId: 't-1', resource: 'campaign:c-1:calls' },
      5,
    );

    expect(result).toEqual({
      acquired: false,
      currentCount: 5,
      limit: 5,
    });
  });

  it('releases a specific lease idempotently via ZREM', async () => {
    redisMock.zrem.mockResolvedValue(1);

    const released = await limiter.release(
      { tenantId: 't-1', resource: 'campaign:c-1:calls' },
      'lease-abc',
    );

    expect(released).toBe(true);
    expect(redisMock.zrem).toHaveBeenCalledWith(
      'synerjoy:tenant:t-1:concurrency:campaign:c-1:calls',
      'lease-abc',
    );
  });

  it('returns active count after pruning expired leases', async () => {
    redisMock.eval.mockResolvedValue(3);

    const count = await limiter.getActiveCount({
      tenantId: 't-1',
      resource: 'campaign:c-1:calls',
    });

    expect(count).toBe(3);
  });

  it('throws on invalid limit or ttl', async () => {
    await expect(
      limiter.acquire({ tenantId: 't-1', resource: 'calls' }, 0),
    ).rejects.toThrow('Concurrency limit must be greater than 0');
  });
});
