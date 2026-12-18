import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import {
  AmdResult,
  CallReportRepositoryPort,
  NegotiationReportData,
  PaymentAgreementReportData,
  PersistedCallStatus,
  TokenUsageReportItem,
} from '../../domain/ports/call-report.repository.port';
import {
  CallLiveStatus,
  CallStateStorePort,
} from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import {
  RetrySkipReason,
  RetryTrigger,
  evaluateCallRetryPolicy,
} from '../../domain/telephony/call-retry.policy';

export interface RecordCallReportInput {
  callId: string;
  tenantId: string;
  campaignId?: string;
  contactId?: string;
  agentId?: string;
  agentType: 'intent' | 'rag';
  direction?: 'outbound' | 'inbound';
  status: PersistedCallStatus;
  fromNumber?: string;
  toNumber?: string;
  livekitRoomName: string;
  livekitSipCallId?: string;
  sipHangupCause?: string;
  amdResult?: AmdResult;
  dispositionCode?: string;
  durationSeconds: number;
  billableSeconds?: number;
  estimatedCostUsd?: number;
  leaseId?: string;
  concurrencyResource?: string;
  transcript?: Array<Record<string, unknown>>;
  sipHeaders?: Record<string, string>;
  negotiation?: NegotiationReportData;
  paymentAgreement?: PaymentAgreementReportData;
  tokenUsage?: TokenUsageReportItem[];
  startedAt?: string;
  answeredAt?: string;
  endedAt?: string;
}

export interface RecordCallReportOutput {
  recorded: boolean;
  persisted: boolean;
  cdrCallId?: string;
  negotiationId?: string;
  agreementId?: string;
  auditLogId?: string;
  tokenUsageCount: number;
  leaseReleased: boolean;
  retryScheduled: boolean;
  retryReason?: RetryTrigger | RetrySkipReason;
  retryCallId?: string;
  retryJobId?: string;
  nextRetryAt?: string;
}

export interface RecordCallReportMetrics {
  recordCallOutcome(
    direction: 'outbound' | 'inbound',
    status: string,
    amdResult: string,
  ): void;
  recordCallRetry(
    reason: string,
    outcome: 'scheduled' | 'deduplicated' | 'exhausted' | 'skipped',
  ): void;
  recordCallStateTransition(toStatus: string, source: string): void;
}

function mapToLiveStatus(
  status: PersistedCallStatus,
  amdResult: AmdResult,
): CallLiveStatus {
  if (amdResult === 'machine' || status === 'voicemail') {
    return 'voicemail';
  }
  if (status === 'no_answer') return 'no_answer';
  if (status === 'busy') return 'busy';
  if (status === 'failed') return 'failed';
  return 'completed';
}

export class RecordCallReportUseCase {
  private readonly logger = new Logger(RecordCallReportUseCase.name);

  constructor(
    private readonly repository: CallReportRepositoryPort,
    private readonly callStateStore: CallStateStorePort,
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    private readonly callQueue: CallQueuePort,
    private readonly retryDelayMs: number,
    private readonly nowProvider: () => Date = () => new Date(),
    private readonly metrics?: RecordCallReportMetrics,
  ) {}

  async execute(input: RecordCallReportInput): Promise<RecordCallReportOutput> {
    const amdResult: AmdResult = input.amdResult ?? 'unknown';
    const liveStatus = mapToLiveStatus(input.status, amdResult);
    const effectivePersistedStatus: PersistedCallStatus =
      amdResult === 'machine' ? 'voicemail' : input.status;

    // 1. Liberar slot de concurrencia en Redis de inmediato
    let leaseReleased = false;
    const existingState = await this.callStateStore.getState(
      input.tenantId,
      input.callId,
    );
    const leaseId = input.leaseId ?? existingState?.metadata?.leaseId;
    const resource =
      input.concurrencyResource ??
      existingState?.metadata?.concurrencyResource ??
      (input.campaignId ? `campaign:${input.campaignId}:calls` : undefined);

    if (leaseId && resource) {
      leaseReleased = await this.concurrencyLimiter.release(
        { tenantId: input.tenantId, resource },
        leaseId,
      );
    }

    const direction =
      input.direction ??
      (existingState?.metadata?.direction === 'inbound'
        ? 'inbound'
        : 'outbound');

    const resolvedFromNumber =
      input.fromNumber ??
      existingState?.metadata?.fromNumber ??
      (direction === 'inbound' ? 'unknown' : 'synerjoy-sip');

    const destinationE164 =
      input.toNumber ??
      existingState?.metadata?.toNumber ??
      existingState?.metadata?.destinationE164 ??
      (direction === 'inbound' ? 'synerjoy-inbound' : '+570000000000');

    const resolvedCampaignId = input.campaignId ?? existingState?.campaignId;
    const resolvedContactId = input.contactId ?? existingState?.contactId;

    // 2. Actualizar estado en vivo en Redis (con protección de máquina de estados)
    const reportStateMeta: Record<string, string> = {
      amdResult,
      ...(input.sipHangupCause ? { sipHangupCause: input.sipHangupCause } : {}),
      ...(input.dispositionCode
        ? { dispositionCode: input.dispositionCode }
        : {}),
      ...(input.livekitSipCallId
        ? { livekitSipCallId: input.livekitSipCallId }
        : {}),
    };

    await this.callStateStore.updateStatus(
      input.tenantId,
      input.callId,
      liveStatus,
      {
        roomName: input.livekitRoomName,
        metadata: reportStateMeta,
      },
      {
        source: 'voicebot_report',
        reason:
          input.sipHangupCause ??
          input.dispositionCode ??
          (amdResult === 'machine' ? 'amd_voicemail' : liveStatus),
      },
    );
    this.metrics?.recordCallStateTransition(liveStatus, 'voicebot_report');
    this.metrics?.recordCallOutcome(direction, liveStatus, amdResult);

    // 3. Persistir transaccionalmente en PostgreSQL con RLS (CDR, negociación, acuerdo, tokens, auditoría)
    const persisted = await this.repository.persistCallReport({
      callId: input.callId,
      tenantId: input.tenantId,
      campaignId: resolvedCampaignId,
      contactId: resolvedContactId,
      agentId: input.agentId,
      agentType: input.agentType,
      direction,
      status: effectivePersistedStatus,
      fromNumber: resolvedFromNumber,
      toNumber: destinationE164,
      livekitRoomName: input.livekitRoomName,
      livekitSipCallId:
        input.livekitSipCallId ?? existingState?.metadata?.livekitSipCallId,
      sipHangupCause: input.sipHangupCause,
      amdResult,
      dispositionCode:
        input.dispositionCode ??
        (amdResult === 'machine' ? 'BUZON_VOZ_AMD' : undefined),
      durationSeconds: input.durationSeconds,
      billableSeconds: input.billableSeconds,
      estimatedCostUsd: input.estimatedCostUsd,
      transcript: input.transcript ?? [],
      sipHeaders: input.sipHeaders,
      negotiation: input.negotiation,
      paymentAgreement: input.paymentAgreement,
      tokenUsage: input.tokenUsage ?? [],
      startedAt: input.startedAt ? new Date(input.startedAt) : undefined,
      answeredAt: input.answeredAt ? new Date(input.answeredAt) : undefined,
      endedAt: input.endedAt ? new Date(input.endedAt) : this.nowProvider(),
    });

    // 4. Evaluar motor puro de reglas de reintento (AMD, busy 486, no_answer 480, SIP 5xx, backoff exponencial + Ley 2300)
    const attemptsCount =
      persisted.contactAttemptsCount ?? Math.max(1, existingState?.attempt ?? 1);
    const maxAttempts = persisted.maxAttemptsPerContact ?? 3;
    const now = this.nowProvider();

    const retryDecision = evaluateCallRetryPolicy({
      direction,
      status: effectivePersistedStatus,
      amdResult,
      sipHangupCause: input.sipHangupCause,
      contactIsDnc: persisted.contactIsDnc,
      destinationE164,
      attemptsCount,
      maxAttempts,
      baseRetryDelayMs: this.retryDelayMs,
      enforceLaw2300: persisted.enforceLaw2300,
      now,
    });

    let retryScheduled = false;
    let retryCallId: string | undefined;
    let retryJobId: string | undefined;
    let nextRetryAtIso: string | undefined;

    if (retryDecision.shouldRetry && retryDecision.nextRetryAt && retryDecision.delayMs) {
      const nextCallId = randomUUID();
      const campaignId = resolvedCampaignId ?? 'default';
      const contactId = resolvedContactId ?? 'unknown';
      const nextAttempt = retryDecision.nextAttempt ?? attemptsCount + 1;

      const enqueued = await this.callQueue.enqueueOutboundCall(
        {
          callId: nextCallId,
          tenantId: input.tenantId,
          campaignId,
          contactId,
          destinationE164,
          agentType: input.agentType,
          attempt: nextAttempt,
          metadata: {
            ...(existingState?.metadata ?? {}),
            retryOfCallId: input.callId,
            retryReason: retryDecision.reason,
            retryAttempt: String(nextAttempt),
            retryScheduledAt: now.toISOString(),
            nextRetryAt: retryDecision.nextRetryAt.toISOString(),
          },
        },
        {
          delayMs: retryDecision.delayMs,
          jobId: `retry-${input.tenantId}-${contactId}-attempt-${nextAttempt}`,
        },
      );

      retryScheduled = !enqueued.deduplicated;
      retryCallId = retryScheduled ? nextCallId : undefined;
      retryJobId = enqueued.jobId;
      nextRetryAtIso = retryDecision.nextRetryAt.toISOString();

      this.metrics?.recordCallRetry(
        retryDecision.reason,
        retryScheduled ? 'scheduled' : 'deduplicated',
      );

      // Sembrar estado en Redis del reintento para trazabilidad inmediata de la cadena
      if (retryScheduled) {
        await this.callStateStore.setState({
          callId: nextCallId,
          tenantId: input.tenantId,
          campaignId,
          contactId,
          status: 'queued',
          attempt: nextAttempt,
          updatedAt: now.toISOString(),
          metadata: {
            ...(existingState?.metadata ?? {}),
            direction: 'outbound',
            destinationE164,
            retryOfCallId: input.callId,
            retryReason: retryDecision.reason,
            nextRetryAt: nextRetryAtIso,
          },
          transitions: [
            {
              from: null,
              to: 'queued',
              at: now.toISOString(),
              source: 'retry_scheduler',
              reason: `${retryDecision.reason}:attempt_${nextAttempt}`,
            },
          ],
        });
      }

      // Enriquecer el estado Redis de la llamada original con el vínculo al reintento
      await this.callStateStore.updateStatus(
        input.tenantId,
        input.callId,
        liveStatus,
        {
          metadata: {
            retryScheduled: String(retryScheduled),
            retryReason: retryDecision.reason,
            retryJobId: enqueued.jobId,
            nextRetryAt: nextRetryAtIso,
            ...(retryCallId ? { nextRetryCallId: retryCallId } : {}),
          },
        },
        {
          source: 'retry_scheduler',
          reason: retryDecision.reason,
        },
      );

      // Persistir next_retry_at en contacts (PostgreSQL con RLS)
      if (
        persisted.persisted &&
        resolvedContactId &&
        this.repository.updateContactNextRetryAt
      ) {
        await this.repository.updateContactNextRetryAt(
          input.tenantId,
          resolvedContactId,
          retryDecision.nextRetryAt,
        );
      }
    } else {
      const metricOutcome =
        retryDecision.reason === 'max_attempts_reached'
          ? 'exhausted'
          : 'skipped';
      this.metrics?.recordCallRetry(retryDecision.reason, metricOutcome);

      // Limpiar next_retry_at si la llamada cerró definitivamente o agotó intentos
      if (
        persisted.persisted &&
        resolvedContactId &&
        direction === 'outbound' &&
        this.repository.updateContactNextRetryAt
      ) {
        await this.repository.updateContactNextRetryAt(
          input.tenantId,
          resolvedContactId,
          null,
        );
      }
    }

    this.logger.log(
      `Call report recorded callId=${input.callId} tenant=${input.tenantId} direction=${direction} status=${liveStatus} amd=${amdResult} sipCause=${input.sipHangupCause ?? 'none'} durationSec=${input.durationSeconds} leaseReleased=${leaseReleased} persisted=${persisted.persisted} cdrId=${persisted.cdrCallId ?? 'n/a'} auditId=${persisted.auditLogId ?? 'n/a'} retryScheduled=${retryScheduled} retryReason=${retryDecision.reason} nextRetryAt=${nextRetryAtIso ?? 'none'}`,
    );

    return {
      recorded: true,
      persisted: persisted.persisted,
      cdrCallId: persisted.cdrCallId,
      negotiationId: persisted.negotiationId,
      agreementId: persisted.agreementId,
      auditLogId: persisted.auditLogId,
      tokenUsageCount: persisted.tokenUsageCount,
      leaseReleased,
      retryScheduled,
      retryReason: retryDecision.reason,
      retryCallId,
      retryJobId,
      nextRetryAt: nextRetryAtIso,
    };
  }
}
