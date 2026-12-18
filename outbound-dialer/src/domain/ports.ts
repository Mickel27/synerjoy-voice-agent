import { ConcurrencyMode } from './concurrency-pool.policy';

export interface OutboundCallJobPayload {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
  maxConcurrency?: number;
  concurrencyMode?: ConcurrencyMode;
  enforceLaw2300?: boolean;
  maxCallsPerSecond?: number;
  attempt?: number;
  metadata?: Record<string, string>;
}

export type CallLiveStatus =
  | 'queued'
  | 'dialing'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'no_answer'
  | 'voicemail'
  | 'busy'
  | 'deferred'
  | 'blocked';

export interface CallStateTransition {
  from: CallLiveStatus | null;
  to: CallLiveStatus;
  at: string;
  source?: string;
  reason?: string;
}

export interface ActiveCallState {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  status: CallLiveStatus;
  attempt: number;
  updatedAt: string;
  roomName?: string;
  error?: string;
  metadata?: Record<string, string>;
  transitions?: CallStateTransition[];
}

export interface RoomCallReference {
  callId: string;
  tenantId: string;
  campaignId?: string;
  contactId?: string;
  leaseId?: string;
  concurrencyResource?: string;
  direction?: 'outbound' | 'inbound';
}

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

export interface ConcurrencyLimiterPort {
  acquire(
    scope: ConcurrencyScope,
    limit: number,
    ttlSeconds?: number,
  ): Promise<ConcurrencyAcquireResult>;
  release(scope: ConcurrencyScope, leaseId: string): Promise<boolean>;
}

export interface RateLimiterPort {
  consumeSlot(
    tenantId: string,
    campaignId: string,
    maxCallsPerSecond: number,
  ): Promise<{ allowed: boolean; currentCps: number; limit: number }>;
}

export interface CallStateStorePort {
  updateStatus(
    tenantId: string,
    callId: string,
    status: CallLiveStatus,
    patch?: Partial<Omit<ActiveCallState, 'callId' | 'tenantId' | 'status'>>,
  ): Promise<ActiveCallState | null>;
  setRoomReference?(
    roomName: string,
    ref: RoomCallReference,
    ttlSeconds?: number,
  ): Promise<void>;
}

export interface OutboundCallRequest {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
  metadata: Record<string, string>;
}

export interface OutboundCallResult {
  roomName: string;
  sipParticipantId: string;
  dispatchId?: string;
}

export interface TelephonyPort {
  dispatchOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResult>;
}

export interface DialerAuthorizeRequest {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
}

export interface DialerAuthorizeResponse {
  allowed: boolean;
  reason?: string;
  retryable?: boolean;
  nextAllowedAt?: string;
  detail?: string;
  policy?: {
    maxConcurrency: number;
    concurrencyMode: ConcurrencyMode;
    inboundPriority: boolean;
    enforceLaw2300: boolean;
    maxCallsPerSecond: number;
    maxAttemptsPerContact: number;
  };
  contactMetadata?: Record<string, string>;
}

export interface ComplianceClientPort {
  authorizeOutboundCall(
    request: DialerAuthorizeRequest,
  ): Promise<DialerAuthorizeResponse>;
}

export interface DeferredCallSchedulerPort {
  scheduleDeferredCall(
    payload: OutboundCallJobPayload,
    nextAllowedAt: Date,
  ): Promise<{ jobId: string; delayMs: number }>;
}
