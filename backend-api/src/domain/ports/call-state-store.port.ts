import type {
  CallStateTransition,
  CallStateTransitionSource,
} from '../telephony/call-state-machine.policy';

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

export interface UpdateCallStatusOptions {
  ttlSeconds?: number;
  source?: CallStateTransitionSource;
  reason?: string;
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

/**
 * Puerto de estado efímero de llamadas en vivo e idempotencia.
 * Respalda transiciones rápidas de estado y previene despachos duplicados.
 */
export interface CallStateStorePort {
  setState(state: ActiveCallState, ttlSeconds?: number): Promise<void>;
  getState(tenantId: string, callId: string): Promise<ActiveCallState | null>;
  updateStatus(
    tenantId: string,
    callId: string,
    status: CallLiveStatus,
    patch?: Partial<Omit<ActiveCallState, 'callId' | 'tenantId' | 'status'>>,
    optionsOrTtl?: number | UpdateCallStatusOptions,
  ): Promise<ActiveCallState | null>;
  deleteState(tenantId: string, callId: string): Promise<void>;
  acquireIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    ttlSeconds?: number,
  ): Promise<boolean>;
  setRoomReference?(
    roomName: string,
    ref: RoomCallReference,
    ttlSeconds?: number,
  ): Promise<void>;
  getRoomReference?(roomName: string): Promise<RoomCallReference | null>;
}
