export type ConcurrencyMode = 'fixed_2_2' | 'dynamic';
export type CallDirection = 'outbound' | 'inbound';
export type AgentKind = 'intent' | 'rag';

export interface TenantConcurrencyConfig {
  maxConcurrency: number;
  mode: ConcurrencyMode;
  inboundPriority: boolean;
  /**
   * Cupos reservados para tráfico Inbound cuando mode === 'dynamic' e inboundPriority === true.
   * Si es 0, Outbound puede usar el pool completo (ej. 4 de 4).
   * Si es 1 con maxConcurrency=4, Outbound usa hasta 3 y queda 1 reservado para Inbound.
   */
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

/**
 * Resuelve el recurso Redis y el techo efectivo de concurrencia para una llamada
 * según la configuración multi-tenant de la arquitectura Synerjoy:
 * - `fixed_2_2`: divide el cupo del tenant en pools separados por agente (ej. 2 intent + 2 rag).
 * - `dynamic`: pool único compartido entre Inbound y Outbound y ambos agentes, con soporte
 *   de reserva prioritaria opcional para Inbound.
 */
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

  // Modo dinámico compartido (Inbound + Outbound)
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
