import { ServiceUnavailableException } from '@nestjs/common';
import {
  CheckReadinessUseCase,
  ReadinessReport,
} from '../../application/health/check-readiness.use-case';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const checkReadinessMock = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<CheckReadinessUseCase>;

  const controller = new HealthController(checkReadinessMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns liveness status ok with timestamp', () => {
    const result = controller.liveness();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('backend-api');
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
  });

  it('returns readiness report when all dependencies are healthy', async () => {
    const report: ReadinessReport = {
      status: 'ok',
      timestamp: '2026-12-11T15:00:00.000Z',
      dependencies: [
        { name: 'postgres-pgvector', status: 'up', latencyMs: 3 },
        { name: 'redis', status: 'up', latencyMs: 1 },
      ],
    };
    checkReadinessMock.execute.mockResolvedValueOnce(report);

    await expect(controller.readiness()).resolves.toEqual(report);
  });

  it('throws ServiceUnavailableException when readiness is degraded', async () => {
    const report: ReadinessReport = {
      status: 'degraded',
      timestamp: '2026-12-11T15:00:00.000Z',
      dependencies: [
        {
          name: 'postgres-pgvector',
          status: 'down',
          latencyMs: 5,
          error: 'connection refused',
        },
        { name: 'redis', status: 'up', latencyMs: 1 },
      ],
    };
    checkReadinessMock.execute.mockResolvedValueOnce(report);

    await expect(controller.readiness()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
