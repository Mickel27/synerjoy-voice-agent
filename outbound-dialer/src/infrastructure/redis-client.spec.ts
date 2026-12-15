import Redis from 'ioredis';
import {
  DialerRedisKeyBuilder,
  RedisCallStateStore,
  RedisConcurrencyLimiter,
  RedisCpsRateLimiter,
} from './redis-client';

describe('outbound-dialer redis adapters', () => {
  const keys = new DialerRedisKeyBuilder('synerjoy');

  it('acquires and releases concurrency lease via Lua script', async () => {
    const redis = {
      eval: jest.fn().mockResolvedValue([1, 1]),
      zrem: jest.fn().mockResolvedValue(1),
    } as unknown as Redis;

    const limiter = new RedisConcurrencyLimiter(redis, keys);
    const lease = await limiter.acquire(
      { tenantId: 't1', resource: 'pool:shared:calls' },
      4,
    );
    expect(lease.acquired).toBe(true);
    expect(lease.currentCount).toBe(1);
    expect(lease.leaseId).toBeDefined();

    const released = await limiter.release(
      { tenantId: 't1', resource: 'pool:shared:calls' },
      lease.leaseId!,
    );
    expect(released).toBe(true);
  });

  it('enforces CPS rate limit per second via Lua script', async () => {
    const redis = {
      eval: jest.fn().mockResolvedValue([0, 2]),
    } as unknown as Redis;

    const cps = new RedisCpsRateLimiter(redis, keys);
    const res = await cps.consumeSlot('t1', 'camp1', 2);
    expect(res).toEqual({ allowed: false, currentCps: 2, limit: 2 });
  });

  it('updates call state preserving existing fields', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(
        JSON.stringify({
          callId: 'c1',
          tenantId: 't1',
          campaignId: 'camp1',
          contactId: 'cnt1',
          status: 'queued',
          attempt: 0,
          updatedAt: '2026-12-14T00:00:00.000Z',
        }),
      ),
      set: jest.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const store = new RedisCallStateStore(redis, keys, 3600);
    const updated = await store.updateStatus('t1', 'c1', 'dialing', {
      attempt: 1,
      roomName: 'room-1',
    });

    expect(updated?.status).toBe('dialing');
    expect(updated?.roomName).toBe('room-1');
    expect(redis.set).toHaveBeenCalledTimes(1);
  });
});
