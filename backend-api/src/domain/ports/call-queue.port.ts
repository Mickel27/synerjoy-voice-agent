import { ConcurrencyMode } from '../concurrency/concurrency-pool.policy';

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

export interface PostCallProcessingJobPayload {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  roomName?: string;
  endedReason: string;
  durationSeconds?: number;
  amdResult?: 'unknown' | 'human' | 'machine' | 'fax';
  dispositionCode?: string;
}

export interface EnqueueJobOptions {
  delayMs?: number;
  priority?: number;
  jobId?: string;
  attempts?: number;
}

export interface EnqueuedJobResult {
  jobId: string;
  queueName: string;
  deduplicated: boolean;
}

/**
 * Puerto de colas de trabajo asíncrono para orquestación de llamadas.
 * Desacopla los casos de uso del motor subyacente (BullMQ / Redis).
 */
export interface CallQueuePort {
  enqueueOutboundCall(
    payload: OutboundCallJobPayload,
    options?: EnqueueJobOptions,
  ): Promise<EnqueuedJobResult>;
  enqueuePostCallProcessing(
    payload: PostCallProcessingJobPayload,
    options?: EnqueueJobOptions,
  ): Promise<EnqueuedJobResult>;
}
