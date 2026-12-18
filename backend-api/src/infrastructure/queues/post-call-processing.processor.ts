import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PostCallProcessingJobPayload } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { CALL_STATE_STORE_PORT } from '../cache/redis.tokens';
import { QUEUE_NAMES } from './queues.constants';

@Injectable()
@Processor(QUEUE_NAMES.POST_CALL_PROCESSING)
export class PostCallProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(PostCallProcessingProcessor.name);

  constructor(
    @Inject(CALL_STATE_STORE_PORT)
    private readonly callStateStore: CallStateStorePort,
  ) {
    super();
  }

  async process(job: Job<PostCallProcessingJobPayload>): Promise<void> {
    const { callId, tenantId, campaignId, endedReason, durationSeconds } =
      job.data;

    await this.callStateStore.updateStatus(
      tenantId,
      callId,
      'completed',
      {
        roomName: job.data.roomName,
      },
      {
        source: 'post_call_worker',
        reason: endedReason,
      },
    );

    this.logger.log(
      `Post-llamada procesada callId=${callId} tenant=${tenantId} campaign=${campaignId} reason=${endedReason} durationSec=${durationSeconds ?? 0}`,
    );
  }
}
