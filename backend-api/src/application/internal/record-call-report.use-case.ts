import { randomUUID } from 'node:crypto';
import { getNextLaw2300WindowStart } from '../../domain/compliance/law2300.policy';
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
  retryJobId?: string;
  nextRetryAt?: string;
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

function isRetryableOutcome(
  status: PersistedCallStatus,
  amdResult: AmdResult,
): boolean {
  return (
    amdResult === 'machine' ||
    status === 'voicemail' ||
    status === 'no_answer' ||
    status === 'busy'
  );
}

export class RecordCallReportUseCase {
  constructor(
    private readonly repository: CallReportRepositoryPort,
    private readonly callStateStore: CallStateStorePort,
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    private readonly callQueue: CallQueuePort,
    private readonly retryDelayMs: number,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  async execute(input: RecordCallReportInput): Promise<RecordCallReportOutput> {
    const amdResult: AmdResult = input.amdResult ?? 'unknown';
    const liveStatus = mapToLiveStatus(input.status, amdResult);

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

    // 2. Actualizar estado en vivo en Redis
    await this.callStateStore.updateStatus(
      input.tenantId,
      input.callId,
      liveStatus,
      {
        roomName: input.livekitRoomName,
      },
    );

    const destinationE164 =
      input.toNumber ?? existingState?.metadata?.destinationE164 ?? '+570000000000';

    // 3. Persistir transaccionalmente en PostgreSQL con RLS (CDR, negociación, acuerdo, tokens, auditoría)
    const persisted = await this.repository.persistCallReport({
      callId: input.callId,
      tenantId: input.tenantId,
      campaignId: input.campaignId ?? existingState?.campaignId,
      contactId: input.contactId ?? existingState?.contactId,
      agentId: input.agentId,
      agentType: input.agentType,
      direction: input.direction ?? 'outbound',
      status: amdResult === 'machine' ? 'voicemail' : input.status,
      fromNumber: input.fromNumber ?? 'synerjoy-sip',
      toNumber: destinationE164,
      livekitRoomName: input.livekitRoomName,
      livekitSipCallId: input.livekitSipCallId,
      sipHangupCause: input.sipHangupCause,
      amdResult,
      dispositionCode:
        input.dispositionCode ??
        (amdResult === 'machine' ? 'BUZON_VOZ_AMD' : undefined),
      durationSeconds: input.durationSeconds,
      billableSeconds: input.billableSeconds,
      estimatedCostUsd: input.estimatedCostUsd,
      transcript: input.transcript ?? [],
      negotiation: input.negotiation,
      paymentAgreement: input.paymentAgreement,
      tokenUsage: input.tokenUsage ?? [],
      startedAt: input.startedAt ? new Date(input.startedAt) : undefined,
      answeredAt: input.answeredAt ? new Date(input.answeredAt) : undefined,
      endedAt: input.endedAt ? new Date(input.endedAt) : this.nowProvider(),
    });

    // 4. Reintento controlado por AMD / no_answer / busy dentro de la siguiente ventana legal Ley 2300
    let retryScheduled = false;
    let retryJobId: string | undefined;
    let nextRetryAtIso: string | undefined;

    const shouldConsiderRetry =
      (input.direction ?? 'outbound') === 'outbound' &&
      isRetryableOutcome(input.status, amdResult) &&
      !persisted.contactIsDnc &&
      destinationE164.startsWith('+57') &&
      destinationE164 !== '+570000000000';

    const attemptsCount =
      persisted.contactAttemptsCount ?? (existingState?.attempt ?? 1);
    const maxAttempts = persisted.maxAttemptsPerContact ?? 3;

    if (shouldConsiderRetry && attemptsCount < maxAttempts) {
      const now = this.nowProvider();
      const rawRetryTime = new Date(now.getTime() + this.retryDelayMs);
      const nextLegalTime =
        persisted.enforceLaw2300 === false
          ? rawRetryTime
          : getNextLaw2300WindowStart(rawRetryTime);

      const delayMs = Math.max(1_000, nextLegalTime.getTime() - now.getTime());
      const nextCallId = randomUUID();
      const campaignId = input.campaignId ?? existingState?.campaignId ?? 'default';
      const contactId = input.contactId ?? existingState?.contactId ?? 'unknown';

      const enqueued = await this.callQueue.enqueueOutboundCall(
        {
          callId: nextCallId,
          tenantId: input.tenantId,
          campaignId,
          contactId,
          destinationE164,
          agentType: input.agentType,
          attempt: attemptsCount,
          metadata: {
            ...(existingState?.metadata ?? {}),
            retryOfCallId: input.callId,
            retryReason: amdResult === 'machine' ? 'voicemail_amd' : input.status,
          },
        },
        {
          delayMs,
          jobId: `retry-${input.tenantId}-${contactId}-attempt-${attemptsCount + 1}`,
        },
      );

      retryScheduled = !enqueued.deduplicated;
      retryJobId = enqueued.jobId;
      nextRetryAtIso = nextLegalTime.toISOString();
    }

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
      retryJobId,
      nextRetryAt: nextRetryAtIso,
    };
  }
}
