import Redis from 'ioredis';
import { RedisHealthAdapter } from './redis-health.adapter';

describe('RedisHealthAdapter', () => {
  const redisMock = {
    ping: jest.fn(),
  } as unknown as jest.Mocked<Redis>;

  const adapter = new RedisHealthAdapter(redisMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns status up when PING responds PONG', async () => {
    redisMock.ping.mockResolvedValueOnce('PONG');

    const result = await adapter.check();

    expect(result.name).toBe('redis');
    expect(result.status).toBe('up');
    expect(typeof result.latencyMs).toBe('number');
  });

  it('returns status down when PING responds unexpectedly', async () => {
    redisMock.ping.mockResolvedValueOnce('LOADING' as never);

    const result = await adapter.check();

    expect(result.name).toBe('redis');
    expect(result.status).toBe('down');
  });

  it('returns status down with error message when PING throws', async () => {
    redisMock.ping.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const result = await adapter.check();

    expect(result.name).toBe('redis');
    expect(result.status).toBe('down');
    expect(result.error).toBe('ECONNREFUSED');
  });
});
