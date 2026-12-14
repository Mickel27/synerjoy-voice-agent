import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  CallQueuePort,
  EnqueueJobOptions,
  EnqueuedJobResult,
  OutboundCallJobPayload,
  PostCallProcessingJobPayload,
} from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { CALL_STATE_STORE_PORT } from '../cache/redis.tokens';
import { JOB_NAMES, QUEUE_NAMES } from './queues.constants';

@Injectable()
export class BullMqCallQueueAdapter implements CallQueuePort {
  constructor(
    @InjectQueue(QUEUE_NAMES.OUTBOUND_CALLS)
    private readonly outboundCallsQueue: Queue<OutboundCallJobPayload>,
    @InjectQueue(QUEUE_NAMES.POST_CALL_PROCESSING)
    private readonly postCallQueue: Queue<PostCallProcessingJobPayload>,
    @Inject(CALL_STATE_STORE_PORT)
    private readonly callStateStore: CallStateStorePort,
  ) {}

  async enqueueOutboundCall(
    payload: OutboundCallJobPayload,
    options?: EnqueueJobOptions,
  ): Promise<EnqueuedJobResult> {
    const jobId = options?.jobId ?? `outbound-${payload.callId}`;
    const acquired = await this.callStateStore.acquireIdempotencyKey(
      payload.tenantId,
      `enqueue:${jobId}`,
    );

    if (!acquired) {
      return {
        jobId,
        queueName: QUEUE_NAMES.OUTBOUND_CALLS,
        deduplicated: true,
      };
    }

    await this.callStateStore.setState({
      callId: payload.callId,
      tenantId: payload.tenantId,
      campaignId: payload.campaignId,
      contactId: payload.contactId,
      status: 'queued',
      attempt: 0,
      updatedAt: new Date().toISOString(),
      metadata: payload.metadata,
    });

    const job = await this.outboundCallsQueue.add(
      JOB_NAMES.DISPATCH_OUTBOUND_CALL,
      payload,
      {
        jobId,
        delay: options?.delayMs,
        priority: options?.priority,
        attempts: options?.attempts,
      },
    );

    return {
      jobId: job.id ?? jobId,
      queueName: QUEUE_NAMES.OUTBOUND_CALLS,
      deduplicated: false,
    };
  }

  async enqueuePostCallProcessing(
    payload: PostCallProcessingJobPayload,
    options?: EnqueueJobOptions,
  ): Promise<EnqueuedJobResult> {
    const jobId = options?.jobId ?? `post-call-${payload.callId}`;
    const acquired = await this.callStateStore.acquireIdempotencyKey(
      payload.tenantId,
      `enqueue:${jobId}`,
    );

    if (!acquired) {
      return {
        jobId,
        queueName: QUEUE_NAMES.POST_CALL_PROCESSING,
        deduplicated: true,
      };
    }

    const job = await this.postCallQueue.add(
      JOB_NAMES.PROCESS_POST_CALL,
      payload,
      {
        jobId,
        delay: options?.delayMs,
        priority: options?.priority,
        attempts: options?.attempts,
      },
    );

    return {
      jobId: job.id ?? jobId,
      queueName: QUEUE_NAMES.POST_CALL_PROCESSING,
      deduplicated: false,
    };
  }
}
