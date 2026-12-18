import { randomUUID } from 'node:crypto';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { PhoneNumberE164 } from '../../domain/value-objects/phone-number-e164.vo';

export class DuplicateDispatchError extends Error {
  constructor(idempotencyKey: string) {
    super(`Duplicate outbound call dispatch for idempotencyKey=${idempotencyKey}`);
    this.name = 'DuplicateDispatchError';
  }
}

export class InvalidDestinationPhoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDestinationPhoneError';
  }
}

export interface DispatchOutboundCallInput {
  callId?: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
  maxConcurrency?: number;
  idempotencyKey?: string;
  metadata?: Record<string, string>;
}

export interface DispatchOutboundCallOutput {
  callId: string;
  jobId: string;
  queueName: string;
  deduplicated: boolean;
  status: 'queued';
  maskedDestination: string;
}

export class DispatchOutboundCallUseCase {
  constructor(
    private readonly callStateStore: CallStateStorePort,
    private readonly callQueue: CallQueuePort,
  ) {}

  async execute(
    input: DispatchOutboundCallInput,
  ): Promise<DispatchOutboundCallOutput> {
    let phone: PhoneNumberE164;
    try {
      phone = PhoneNumberE164.create(input.destinationE164);
    } catch (error) {
      throw new InvalidDestinationPhoneError(
        error instanceof Error ? error.message : 'Invalid destination phone',
      );
    }

    if (input.idempotencyKey) {
      const acquired = await this.callStateStore.acquireIdempotencyKey(
        input.tenantId,
        input.idempotencyKey,
      );
      if (!acquired) {
        throw new DuplicateDispatchError(input.idempotencyKey);
      }
    }

    const callId = input.callId ?? randomUUID();
    const nowIso = new Date().toISOString();

    await this.callStateStore.setState({
      callId,
      tenantId: input.tenantId,
      campaignId: input.campaignId,
      contactId: input.contactId,
      status: 'queued',
      attempt: 0,
      updatedAt: nowIso,
      metadata: {
        ...(input.metadata ?? {}),
        direction: 'outbound',
        destinationE164: phone.toString(),
      },
      transitions: [
        {
          from: null,
          to: 'queued',
          at: nowIso,
          source: 'dispatch',
          reason: 'outbound_enqueued',
        },
      ],
    });

    const enqueued = await this.callQueue.enqueueOutboundCall({
      callId,
      tenantId: input.tenantId,
      campaignId: input.campaignId,
      contactId: input.contactId,
      destinationE164: phone.toString(),
      agentType: input.agentType,
      maxConcurrency: input.maxConcurrency,
      metadata: input.metadata,
    });

    return {
      callId,
      jobId: enqueued.jobId,
      queueName: enqueued.queueName,
      deduplicated: enqueued.deduplicated,
      status: 'queued',
      maskedDestination: phone.toMasked(),
    };
  }
}
