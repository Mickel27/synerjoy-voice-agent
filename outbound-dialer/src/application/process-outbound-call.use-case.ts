import {
  ConcurrencyMode,
  resolveConcurrencySlot,
} from '../domain/concurrency-pool.policy';
import { isWithinLaw2300Window } from '../domain/law2300.policy';
import {
  CallStateStorePort,
  ComplianceClientPort,
  ConcurrencyLimiterPort,
  DeferredCallSchedulerPort,
  OutboundCallJobPayload,
  RateLimiterPort,
  TelephonyPort,
} from '../domain/ports';

export class ConcurrencyLimitExceededError extends Error {
  constructor(tenantId: string, resource: string, limit: number) {
    super(
      `Concurrency limit (${limit}) reached for tenant=${tenantId}, resource=${resource}`,
    );
    this.name = 'ConcurrencyLimitExceededError';
  }
}

export class RateLimitExceededError extends Error {
  constructor(tenantId: string, campaignId: string, limit: number) {
    super(
      `CPS rate limit (${limit}/s) reached for tenant=${tenantId}, campaign=${campaignId}`,
    );
    this.name = 'RateLimitExceededError';
  }
}

export interface ProcessOutboundCallDefaults {
  maxConcurrency: number;
  concurrencyMode: ConcurrencyMode;
  inboundPriority: boolean;
  inboundReservedSlots: number;
  maxCallsPerSecond: number;
  enforceLaw2300: boolean;
  telephonyProvider: string;
}

export interface DialerMetricsRecorder {
  recordDispatch(
    provider: string,
    agentType: string,
    outcome: 'success' | 'error',
    durationSeconds: number,
  ): void;
  recordComplianceBlock(tenantId: string, reason: string): void;
  recordConcurrencyRejection(tenantId: string, resource: string): void;
  recordCpsRejection(tenantId: string, campaignId: string): void;
}

export type ProcessOutboundCallResult =
  | {
      callId: string;
      status: 'dialing';
      leaseId: string;
      concurrencyResource: string;
      roomName: string;
      sipParticipantId: string;
      dispatchId?: string;
    }
  | {
      callId: string;
      status: 'deferred';
      reason: string;
      nextAllowedAt: string;
      deferredJobId: string;
    }
  | {
      callId: string;
      status: 'blocked';
      reason: string;
      detail: string;
    };

export interface DialerLogger {
  info(msg: string, obj?: Record<string, unknown>): void;
  warn(msg: string, obj?: Record<string, unknown>): void;
  error(msg: string, obj?: Record<string, unknown>): void;
}

/**
 * Caso de uso principal del contenedor independiente `#3 outbound-dialer`.
 * Frontera estricta de responsabilidad:
 * - Valida Ley 2300 / DNC / tope de intentos (local + autorización backend-api).
 * - Aplica rate-limit CPS y semáforo de concurrencia compartida (4 slots: 2+2 o dinámico).
 * - Crea la sala y origina la llamada SIP hacia el VoiceBot correspondiente.
 * - NO administra la conversación (finaliza inmediatamente al despachar).
 */
export class ProcessOutboundCallUseCase {
  constructor(
    private readonly complianceClient: ComplianceClientPort,
    private readonly rateLimiter: RateLimiterPort,
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    private readonly callStateStore: CallStateStorePort,
    private readonly telephony: TelephonyPort,
    private readonly deferredScheduler: DeferredCallSchedulerPort,
    private readonly metrics: DialerMetricsRecorder,
    private readonly defaults: ProcessOutboundCallDefaults,
    private readonly logger: DialerLogger,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  async execute(
    payload: OutboundCallJobPayload,
    attemptsMade = 0,
  ): Promise<ProcessOutboundCallResult> {
    const now = this.nowProvider();
    const {
      callId,
      tenantId,
      campaignId,
      contactId,
      destinationE164,
      agentType,
    } = payload;

    // 1. Autorización regulatoria y política multi-tenant desde backend-api (dueño único de PostgreSQL)
    const auth = await this.complianceClient.authorizeOutboundCall({
      callId,
      tenantId,
      campaignId,
      contactId,
      destinationE164,
      agentType,
    });

    const enforceLaw2300 =
      payload.enforceLaw2300 ??
      auth.policy?.enforceLaw2300 ??
      this.defaults.enforceLaw2300;

    if (!auth.allowed) {
      const reason = auth.reason ?? 'compliance_blocked';
      const detail = auth.detail ?? `Blocked by compliance policy (${reason})`;
      this.metrics.recordComplianceBlock(tenantId, reason);

      if (auth.retryable && auth.nextAllowedAt) {
        const nextAllowedDate = new Date(auth.nextAllowedAt);
        const scheduled = await this.deferredScheduler.scheduleDeferredCall(
          payload,
          nextAllowedDate,
        );
        await this.callStateStore.updateStatus(tenantId, callId, 'deferred', {
          attempt: attemptsMade + 1,
          error: detail,
          metadata: {
            ...(payload.metadata ?? {}),
            nextAllowedAt: nextAllowedDate.toISOString(),
            blockReason: reason,
          },
        });
        this.logger.warn('Outbound call deferred by compliance policy', {
          callId,
          tenantId,
          campaignId,
          reason,
          nextAllowedAt: nextAllowedDate.toISOString(),
          deferredJobId: scheduled.jobId,
        });
        return {
          callId,
          status: 'deferred',
          reason,
          nextAllowedAt: nextAllowedDate.toISOString(),
          deferredJobId: scheduled.jobId,
        };
      }

      await this.callStateStore.updateStatus(tenantId, callId, 'blocked', {
        attempt: attemptsMade + 1,
        error: detail,
        metadata: {
          ...(payload.metadata ?? {}),
          blockReason: reason,
        },
      });
      this.logger.warn('Outbound call permanently blocked by compliance', {
        callId,
        tenantId,
        campaignId,
        reason,
      });
      return {
        callId,
        status: 'blocked',
        reason,
        detail,
      };
    }

    // 2. Defensa en profundidad: verificación local de ventana horaria y festivos Ley 2300
    if (enforceLaw2300) {
      const windowCheck = isWithinLaw2300Window(now);
      if (!windowCheck.allowed && windowCheck.nextAllowedAt) {
        const reason = windowCheck.reason ?? 'outside_legal_window';
        this.metrics.recordComplianceBlock(tenantId, reason);
        const scheduled = await this.deferredScheduler.scheduleDeferredCall(
          payload,
          windowCheck.nextAllowedAt,
        );
        await this.callStateStore.updateStatus(tenantId, callId, 'deferred', {
          attempt: attemptsMade + 1,
          error: `Ley 2300 local guard: ${reason}`,
          metadata: {
            ...(payload.metadata ?? {}),
            nextAllowedAt: windowCheck.nextAllowedAt.toISOString(),
            blockReason: reason,
          },
        });
        this.logger.warn('Outbound call deferred by local Ley 2300 guard', {
          callId,
          tenantId,
          reason,
          nextAllowedAt: windowCheck.nextAllowedAt.toISOString(),
        });
        return {
          callId,
          status: 'deferred',
          reason,
          nextAllowedAt: windowCheck.nextAllowedAt.toISOString(),
          deferredJobId: scheduled.jobId,
        };
      }
    }

    // 3. Control de tasa de marcación (CPS) por campaña/tenant en Redis
    const maxCps =
      payload.maxCallsPerSecond ??
      auth.policy?.maxCallsPerSecond ??
      this.defaults.maxCallsPerSecond;

    const cpsResult = await this.rateLimiter.consumeSlot(
      tenantId,
      campaignId,
      maxCps,
    );
    if (!cpsResult.allowed) {
      this.metrics.recordCpsRejection(tenantId, campaignId);
      this.logger.warn('Outbound CPS rate limit reached, retrying with backoff', {
        callId,
        tenantId,
        campaignId,
        currentCps: cpsResult.currentCps,
        limit: cpsResult.limit,
      });
      throw new RateLimitExceededError(tenantId, campaignId, cpsResult.limit);
    }

    // 4. Semáforo de concurrencia compartida (4 slots: modo fixed_2_2 o dynamic)
    const maxConcurrency =
      payload.maxConcurrency ??
      auth.policy?.maxConcurrency ??
      this.defaults.maxConcurrency;
    const concurrencyMode =
      payload.concurrencyMode ??
      auth.policy?.concurrencyMode ??
      this.defaults.concurrencyMode;
    const inboundPriority =
      auth.policy?.inboundPriority ?? this.defaults.inboundPriority;

    const resolvedSlot = resolveConcurrencySlot(
      {
        maxConcurrency,
        mode: concurrencyMode,
        inboundPriority,
        inboundReservedSlots: this.defaults.inboundReservedSlots,
      },
      { agentType, direction: 'outbound' },
    );

    const scope = {
      tenantId,
      resource: resolvedSlot.resource,
    };

    const lease = await this.concurrencyLimiter.acquire(
      scope,
      resolvedSlot.limit,
    );
    if (!lease.acquired || !lease.leaseId) {
      this.metrics.recordConcurrencyRejection(tenantId, resolvedSlot.resource);
      this.logger.warn('Concurrency pool full, retrying with backoff', {
        callId,
        tenantId,
        resource: resolvedSlot.resource,
        active: lease.currentCount,
        limit: lease.limit,
      });
      throw new ConcurrencyLimitExceededError(
        tenantId,
        resolvedSlot.resource,
        lease.limit,
      );
    }

    // 5. Despacho telefónico (LiveKit SIP / Mock) — frontera del marcador termina aquí
    const startedAt = process.hrtime.bigint();
    const mergedMetadata: Record<string, string> = {
      ...(auth.contactMetadata ?? {}),
      ...(payload.metadata ?? {}),
      leaseId: lease.leaseId,
      concurrencyResource: resolvedSlot.resource,
      concurrencyMode: resolvedSlot.mode,
      destinationE164,
    };

    try {
      const dispatchResult = await this.telephony.dispatchOutboundCall({
        callId,
        tenantId,
        campaignId,
        contactId,
        destinationE164,
        agentType,
        metadata: mergedMetadata,
      });

      await this.callStateStore.updateStatus(tenantId, callId, 'dialing', {
        attempt: attemptsMade + 1,
        roomName: dispatchResult.roomName,
        metadata: mergedMetadata,
      });

      if (this.callStateStore.setRoomReference) {
        await this.callStateStore.setRoomReference(dispatchResult.roomName, {
          callId,
          tenantId,
          campaignId,
          contactId,
          leaseId: lease.leaseId,
          concurrencyResource: resolvedSlot.resource,
          direction: 'outbound',
        });
      }

      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metrics.recordDispatch(
        this.defaults.telephonyProvider,
        agentType,
        'success',
        durationSeconds,
      );

      this.logger.info('Outbound call dispatched by independent dialer', {
        callId,
        tenantId,
        campaignId,
        contactId,
        agentType,
        roomName: dispatchResult.roomName,
        resource: resolvedSlot.resource,
        active: `${lease.currentCount}/${lease.limit}`,
      });

      return {
        callId,
        status: 'dialing',
        leaseId: lease.leaseId,
        concurrencyResource: resolvedSlot.resource,
        roomName: dispatchResult.roomName,
        sipParticipantId: dispatchResult.sipParticipantId,
        dispatchId: dispatchResult.dispatchId,
      };
    } catch (error) {
      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metrics.recordDispatch(
        this.defaults.telephonyProvider,
        agentType,
        'error',
        durationSeconds,
      );
      await this.concurrencyLimiter.release(scope, lease.leaseId);
      await this.callStateStore.updateStatus(tenantId, callId, 'failed', {
        attempt: attemptsMade + 1,
        error: error instanceof Error ? error.message : 'Unknown dispatch error',
      });
      throw error;
    }
  }
}
