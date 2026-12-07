import {
  DependencyHealth,
  HealthCheckerPort,
} from '../../domain/ports/health-checker.port';

export interface ReadinessReport {
  status: 'ok' | 'degraded';
  timestamp: string;
  dependencies: DependencyHealth[];
}

export class CheckReadinessUseCase {
  constructor(private readonly checkers: HealthCheckerPort[]) {}

  async execute(): Promise<ReadinessReport> {
    const dependencies = await Promise.all(
      this.checkers.map((checker) => checker.check()),
    );

    const allUp = dependencies.every((dep) => dep.status === 'up');

    return {
      status: allUp ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      dependencies,
    };
  }
}
