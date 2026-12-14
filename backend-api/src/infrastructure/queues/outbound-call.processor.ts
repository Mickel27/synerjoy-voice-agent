import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { OutboundCallJobPayload } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import { TelephonyPort } from '../../domain/ports/telephony.port';
import {
  CALL_STATE_STORE_PORT,
  CONCURRENCY_LIMITER_PORT,
} from '../cache/redis.tokens';
import { EnvConfig } from '../config/env.schema';
import { MetricsService } from '../observability/metrics.service';
import { TELEPHONY_PORT } from '../telephony/telephony.tokens';
import { QUEUE_NAMES } from './queues.constants';

export class ConcurrencyLimitExceededError extends Error {
  constructor(tenantId: string, campaignId: string, limit: number) {
    super(
      `Concurrency limit (${limit}) reached for tenant=${tenantId}, campaign=${campaignId}`,
    );
    this.name = 'ConcurrencyLimitExceededError';
  }
}

export interface OutboundCallProcessResult {
  callId: string;
  status: 'dialing';
  leaseId: string;
  roomName: string;
  sipParticipantId: string;
  dispatchId?: string;
}

@Injectable()
@Processor(QUEUE_NAMES.OUTBOUND_CALLS)
export class OutboundCallProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboundCallProcessor.name);
  private readonly defaultMaxConcurrency: number;
  private readonly telephonyProvider: string;

  constructor(
    @Inject(CONCURRENCY_LIMITER_PORT)
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    @Inject(CALL_STATE_STORE_PORT)
    private readonly callStateStore: CallStateStorePort,
    @Inject(TELEPHONY_PORT)
    private readonly telephony: TelephonyPort,
    private readonly metricsService: MetricsService,
    config: ConfigService<EnvConfig, true>,
  ) {
    super();
    this.defaultMaxConcurrency = config.get('CALL_MAX_CONCURRENCY_DEFAULT', {
      infer: true,
    });
    this.telephonyProvider = config.get('TELEPHONY_PROVIDER', {
      infer: true,
    });
  }

  async process(
    job: Job<OutboundCallJobPayload>,
  ): Promise<OutboundCallProcessResult> {
    const {
      callId,
      tenantId,
      campaignId,
      contactId,
      destinationE164,
      agentType,
      metadata,
    } = job.data;
    const limit = job.data.maxConcurrency ?? this.defaultMaxConcurrency;
    const scope = {
      tenantId,
      resource: `campaign:${campaignId}:calls`,
    };

    const lease = await this.concurrencyLimiter.acquire(scope, limit);
    if (!lease.acquired || !lease.leaseId) {
      this.metricsService.recordConcurrencyRejection(tenantId, campaignId);
      this.logger.warn(
        `Concurrencia agotada (${lease.currentCount}/${lease.limit}) para tenant=${tenantId} campaign=${campaignId} callId=${callId}. Reintentando con backoff.`,
      );
      throw new ConcurrencyLimitExceededError(tenantId, campaignId, limit);
    }

    const startedAt = process.hrtime.bigint();
    try {
      const dispatchResult = await this.telephony.dispatchOutboundCall({
        callId,
        tenantId,
        campaignId,
        contactId,
        destinationE164,
        agentType,
        metadata: {
          ...(metadata ?? {}),
          leaseId: lease.leaseId,
        },
      });

      await this.callStateStore.updateStatus(tenantId, callId, 'dialing', {
        attempt: job.attemptsMade + 1,
        roomName: dispatchResult.roomName,
      });

      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metricsService.recordCallDispatch(
        this.telephonyProvider,
        agentType,
        'success',
        durationSeconds,
      );

      this.logger.log(
        `Despacho de llamada ejecutado callId=${callId} tenant=${tenantId} campaign=${campaignId} contact=${contactId} agentType=${agentType} room=${dispatchResult.roomName} active=${lease.currentCount}/${lease.limit}`,
      );

      return {
        callId,
        status: 'dialing',
        leaseId: lease.leaseId,
        roomName: dispatchResult.roomName,
        sipParticipantId: dispatchResult.sipParticipantId,
        dispatchId: dispatchResult.dispatchId,
      };
    } catch (error) {
      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metricsService.recordCallDispatch(
        this.telephonyProvider,
        agentType,
        'error',
        durationSeconds,
      );
      await this.concurrencyLimiter.release(scope, lease.leaseId);
      await this.callStateStore.updateStatus(tenantId, callId, 'failed', {
        attempt: job.attemptsMade + 1,
        error: error instanceof Error ? error.message : 'Unknown dispatch error',
      });
      throw error;
    }
  }
}
