import { Pool } from 'pg';
import { DatabaseHealthAdapter } from './database-health.adapter';

describe('DatabaseHealthAdapter', () => {
  const queryMock = jest.fn();
  const endMock = jest.fn();
  const poolMock = {
    query: queryMock,
    end: endMock,
  } as unknown as Pool;

  const adapter = new DatabaseHealthAdapter(poolMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns status up when SELECT 1 succeeds', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });

    const result = await adapter.check();

    expect(result.name).toBe('postgres-pgvector');
    expect(result.status).toBe('up');
    expect(typeof result.latencyMs).toBe('number');
    expect(result.error).toBeUndefined();
  });

  it('returns status down with error message when query fails', async () => {
    queryMock.mockRejectedValueOnce(new Error('connection timeout'));

    const result = await adapter.check();

    expect(result.name).toBe('postgres-pgvector');
    expect(result.status).toBe('down');
    expect(result.error).toBe('connection timeout');
  });

  it('closes pool on application shutdown', async () => {
    endMock.mockResolvedValueOnce(undefined);

    await adapter.onApplicationShutdown();

    expect(endMock).toHaveBeenCalledTimes(1);
  });
});
