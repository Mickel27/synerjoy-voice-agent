export type DependencyStatus = 'up' | 'down';

export interface DependencyHealth {
  name: string;
  status: DependencyStatus;
  latencyMs: number;
  error?: string;
}

export interface HealthCheckerPort {
  readonly dependencyName: string;
  check(): Promise<DependencyHealth>;
}
