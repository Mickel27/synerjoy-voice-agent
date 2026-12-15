export type ConcurrencyMode = 'fixed_2_2' | 'dynamic';
export type CallDirection = 'outbound' | 'inbound';
export type AgentKind = 'intent' | 'rag';

export interface TenantConcurrencyConfig {
  maxConcurrency: number;
  mode: ConcurrencyMode;
  inboundPriority: boolean;
  inboundReservedSlots?: number;
}

export interface ConcurrencySlotRequest {
  agentType: AgentKind;
  direction: CallDirection;
}

export interface ResolvedConcurrencySlot {
  resource: string;
  limit: number;
  mode: ConcurrencyMode;
}

export function resolveConcurrencySlot(
  config: TenantConcurrencyConfig,
  request: ConcurrencySlotRequest,
): ResolvedConcurrencySlot {
  const maxTotal = Math.max(1, Math.floor(config.maxConcurrency));

  if (config.mode === 'fixed_2_2') {
    const intentLimit = Math.max(1, Math.floor(maxTotal / 2));
    const ragLimit = Math.max(1, maxTotal - intentLimit);
    return {
      resource: `pool:agent:${request.agentType}`,
      limit: request.agentType === 'intent' ? intentLimit : ragLimit,
      mode: 'fixed_2_2',
    };
  }

  const reserved =
    config.inboundPriority && request.direction === 'outbound'
      ? Math.max(
          0,
          Math.min(
            Math.floor(config.inboundReservedSlots ?? 0),
            Math.max(0, maxTotal - 1),
          ),
        )
      : 0;

  return {
    resource: 'pool:shared:calls',
    limit: Math.max(1, maxTotal - reserved),
    mode: 'dynamic',
  };
}
