import { ConcurrencyMode } from '../concurrency/concurrency-pool.policy';

export type PersistedCallStatus =
  | 'initiated'
  | 'ringing'
  | 'answered'
  | 'completed'
  | 'busy'
  | 'no_answer'
  | 'voicemail'
  | 'failed'
  | 'transferred';

export type AmdResult = 'unknown' | 'human' | 'machine' | 'fax';

export interface DialerAuthorizationContext {
  tenantPolicy: {
    maxConcurrency: number;
    concurrencyMode: ConcurrencyMode;
    inboundPriority: boolean;
  };
  campaignPolicy?: {
    enforceLaw2300: boolean;
    maxAttemptsPerContact: number;
    maxCallsPerSecond: number;
  };
  contact?: {
    id: string;
    isDnc: boolean;
    attemptsCount: number;
    lastEffectiveContactAt: Date | null;
    metadata: Record<string, string>;
  };
}

export interface TokenUsageReportItem {
  provider: string;
  model: string;
  operation: 'stt' | 'llm' | 'tts' | 'embedding';
  inputTokens?: number;
  outputTokens?: number;
  sttSeconds?: number;
  ttsCharacters?: number;
  estimatedCostUsd?: number;
}

export interface NegotiationReportData {
  identityVerified: boolean;
  offersPresented?: Array<Record<string, unknown>>;
  objectionsDetected?: string[];
  ragChunkIds?: string[];
  summary?: string;
}

export interface PaymentAgreementReportData {
  agreedAmountCop: number;
  discountPct?: number;
  installmentsCount: number;
  firstDueDate: string; // ISO date YYYY-MM-DD or full ISO timestamp
  paymentChannel?: string;
  notes?: string;
}

export interface PersistCallReportInput {
  callId: string;
  tenantId: string;
  campaignId?: string;
  contactId?: string;
  agentId?: string;
  agentType: 'intent' | 'rag';
  direction: 'outbound' | 'inbound';
  status: PersistedCallStatus;
  fromNumber: string;
  toNumber: string;
  livekitRoomName: string;
  livekitSipCallId?: string;
  sipHangupCause?: string;
  amdResult: AmdResult;
  dispositionCode?: string;
  durationSeconds: number;
  billableSeconds?: number;
  estimatedCostUsd?: number;
  transcript: Array<Record<string, unknown>>;
  negotiation?: NegotiationReportData;
  paymentAgreement?: PaymentAgreementReportData;
  tokenUsage?: TokenUsageReportItem[];
  startedAt?: Date;
  answeredAt?: Date;
  endedAt?: Date;
  nextRetryAt?: Date | null;
}

export interface PersistCallReportResult {
  persisted: boolean;
  cdrCallId?: string;
  negotiationId?: string;
  agreementId?: string;
  tokenUsageCount: number;
  auditLogId?: string;
  contactAttemptsCount?: number;
  maxAttemptsPerContact?: number;
  contactIsDnc?: boolean;
  enforceLaw2300?: boolean;
}

export interface CallReportRepositoryPort {
  getDialerAuthorizationContext(
    tenantId: string,
    campaignId: string,
    contactId: string,
  ): Promise<DialerAuthorizationContext | null>;

  persistCallReport(
    input: PersistCallReportInput,
  ): Promise<PersistCallReportResult>;
}
