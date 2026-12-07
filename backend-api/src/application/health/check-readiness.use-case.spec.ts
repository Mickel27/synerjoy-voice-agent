import { HealthCheckerPort } from '../../domain/ports/health-checker.port';
import { CheckReadinessUseCase } from './check-readiness.use-case';

describe('CheckReadinessUseCase', () => {
  it('returns ok when all dependencies are up', async () => {
    const dbChecker: HealthCheckerPort = {
      dependencyName: 'postgres-pgvector',
      check: async () => ({
        name: 'postgres-pgvector',
        status: 'up',
        latencyMs: 4,
      }),
    };
    const redisChecker: HealthCheckerPort = {
      dependencyName: 'redis',
      check: async () => ({ name: 'redis', status: 'up', latencyMs: 2 }),
    };

    const useCase = new CheckReadinessUseCase([dbChecker, redisChecker]);
    const report = await useCase.execute();

    expect(report.status).toBe('ok');
    expect(report.dependencies).toHaveLength(2);
  });

  it('returns degraded when any dependency is down', async () => {
    const dbChecker: HealthCheckerPort = {
      dependencyName: 'postgres-pgvector',
      check: async () => ({
        name: 'postgres-pgvector',
        status: 'down',
        latencyMs: 10,
        error: 'connection refused',
      }),
    };
    const redisChecker: HealthCheckerPort = {
      dependencyName: 'redis',
      check: async () => ({ name: 'redis', status: 'up', latencyMs: 2 }),
    };

    const useCase = new CheckReadinessUseCase([dbChecker, redisChecker]);
    const report = await useCase.execute();

    expect(report.status).toBe('degraded');
  });
});
