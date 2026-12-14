import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { EnvConfig } from '../config/env.schema';
import { RedisCacheAdapter } from './redis-cache.adapter';
import { RedisKeyBuilder } from './redis-key.builder';

describe('RedisCacheAdapter', () => {
  const redisMock = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    exists: jest.fn(),
  };

  const configMock = {
    get: jest.fn().mockReturnValue('synerjoy'),
  } as unknown as ConfigService<EnvConfig, true>;

  const keyBuilder = new RedisKeyBuilder(configMock);
  const adapter = new RedisCacheAdapter(
    redisMock as unknown as Redis,
    keyBuilder,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stores serialized JSON under tenant-scoped key with TTL', async () => {
    await adapter.set('t-1', 'rag:faq-1', { answer: 'Hola' }, 120);

    expect(redisMock.set).toHaveBeenCalledWith(
      'synerjoy:tenant:t-1:cache:rag:faq-1',
      JSON.stringify({ answer: 'Hola' }),
      'EX',
      120,
    );
  });

  it('reads and parses stored JSON', async () => {
    redisMock.get.mockResolvedValue(JSON.stringify({ score: 0.95 }));

    const result = await adapter.get<{ score: number }>('t-1', 'rag:faq-1');

    expect(redisMock.get).toHaveBeenCalledWith(
      'synerjoy:tenant:t-1:cache:rag:faq-1',
    );
    expect(result).toEqual({ score: 0.95 });
  });

  it('returns null on cache miss', async () => {
    redisMock.get.mockResolvedValue(null);

    const result = await adapter.get('t-1', 'missing');
    expect(result).toBeNull();
  });

  it('deletes and checks existence using tenant-scoped keys', async () => {
    redisMock.exists.mockResolvedValue(1);

    expect(await adapter.exists('t-1', 'k')).toBe(true);
    await adapter.delete('t-1', 'k');

    expect(redisMock.exists).toHaveBeenCalledWith('synerjoy:tenant:t-1:cache:k');
    expect(redisMock.del).toHaveBeenCalledWith('synerjoy:tenant:t-1:cache:k');
  });
});
