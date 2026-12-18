import {
  AgentKind,
  ConcurrencyMode,
} from '../concurrency/concurrency-pool.policy';
import { TenantInboundDidRule } from '../telephony/inbound-routing.policy';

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
  sipHeaders?: Record<string, string>;
  negotiation?: NegotiationReportData;
  paymentAgreement?: PaymentAgreementReportData;
  tokenUsage?: TokenUsageReportItem[];
  startedAt?: Date;
  answeredAt?: Date;
  endedAt?: Date;
  nextRetryAt?: Date | null;
}

export interface ResolveInboundContextQuery {
  tenantId?: string;
  tenantSlug?: string;
  defaultTenantSlug?: string;
  fromNumberE164?: string;
  toNumberE164?: string;
  campaignId?: string;
  documentLast4?: string;
  obligationRef?: string;
  preferredAgentType?: AgentKind;
}

export interface InboundCallContextData {
  tenant: {
    id: string;
    slug: string;
    name: string;
    maxConcurrency: number;
    concurrencyMode: ConcurrencyMode;
    inboundPriority: boolean;
    defaultAgentType?: AgentKind;
    didRule?: TenantInboundDidRule;
  };
  agent?: {
    id: string;
    type: AgentKind;
    livekitAgentName: string;
  };
  campaignId?: string;
  contact?: {
    id: string;
    campaignId: string;
    isDnc: boolean;
    metadata: Record<string, string>;
  };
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

export interface PersistedCallTrace {
  cdr: {
    id: string;
    tenantId: string;
    campaignId: string | null;
    contactId: string | null;
    agentId: string;
    agentType: string;
    direction: string;
    status: string;
    fromNumber: string;
    toNumber: string;
    livekitRoomName: string;
    livekitSipCallId: string | null;
    sipHangupCause: string | null;
    amdResult: string;
    dispositionCode: string | null;
    durationSeconds: number;
    billableSeconds: number;
    estimatedCostUsd: string;
    transcriptCount: number;
    sipHeaders: Record<string, string>;
    startedAt: string;
    answeredAt: string | null;
    endedAt: string | null;
  };
  contact?: {
    id: string;
    status: string;
    attemptsCount: number;
    isDnc: boolean;
    lastAttemptAt: string | null;
    lastEffectiveContactAt: string | null;
    nextRetryAt: string | null;
  };
  negotiations: Array<{
    id: string;
    identityVerified: boolean;
    summary: string | null;
    createdAt: string;
  }>;
  agreements: Array<{
    id: string;
    status: string;
    agreedAmountCop: string;
    discountPct: string;
    installmentsCount: number;
    firstDueDate: string;
    evidenceHash: string | null;
  }>;
  tokenUsage: {
    recordsCount: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalSttSeconds: number;
    totalTtsCharacters: number;
    totalEstimatedCostUsd: number;
  };
  auditLogs: Array<{
    id: string;
    actorType: string;
    actorId: string;
    action: string;
    correlationId: string | null;
    entryHash: string;
    prevHash: string | null;
    createdAt: string;
  }>;
}

export interface CallReportRepositoryPort {
  getDialerAuthorizationContext(
    tenantId: string,
    campaignId: string,
    contactId: string,
  ): Promise<DialerAuthorizationContext | null>;

  resolveInboundCallContext?(
    query: ResolveInboundContextQuery,
  ): Promise<InboundCallContextData | null>;

  persistCallReport(
    input: PersistCallReportInput,
  ): Promise<PersistCallReportResult>;

  updateContactNextRetryAt?(
    tenantId: string,
    contactId: string,
    nextRetryAt: Date | null,
  ): Promise<void>;

  getCallTrace?(
    tenantId: string,
    callId: string,
  ): Promise<PersistedCallTrace | null>;
}
