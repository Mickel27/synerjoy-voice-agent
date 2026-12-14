export interface ConcurrencyScope {
  tenantId: string;
  resource: string;
}

export interface ConcurrencyAcquireResult {
  acquired: boolean;
  currentCount: number;
  limit: number;
  leaseId?: string;
}

/**
 * Puerto de semáforo de concurrencia distribuido multi-tenant.
 * Controla límites de llamadas simultáneas por tenant o campaña usando leases con TTL
 * para evitar fugas de cupos ante caídas inesperadas de workers.
 */
export interface ConcurrencyLimiterPort {
  acquire(
    scope: ConcurrencyScope,
    limit: number,
    ttlSeconds?: number,
  ): Promise<ConcurrencyAcquireResult>;
  release(scope: ConcurrencyScope, leaseId: string): Promise<boolean>;
  getActiveCount(scope: ConcurrencyScope): Promise<number>;
}
