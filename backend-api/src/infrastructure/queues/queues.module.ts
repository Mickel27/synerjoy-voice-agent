import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.schema';
import { BullMqCallQueueAdapter } from './bullmq-call-queue.adapter';
import { OutboundCallProcessor } from './outbound-call.processor';
import { PostCallProcessingProcessor } from './post-call-processing.processor';
import { CALL_QUEUE_PORT, QUEUE_NAMES } from './queues.constants';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const password = config.get('REDIS_PASSWORD', { infer: true });
        return {
          prefix: config.get('BULLMQ_PREFIX', { infer: true }),
          connection: {
            host: config.get('REDIS_HOST', { infer: true }),
            port: config.get('REDIS_PORT', { infer: true }),
            password: password || undefined,
            maxRetriesPerRequest: null,
          },
          defaultJobOptions: {
            attempts: config.get('BULLMQ_DEFAULT_ATTEMPTS', { infer: true }),
            backoff: {
              type: 'exponential',
              delay: config.get('BULLMQ_DEFAULT_BACKOFF_MS', { infer: true }),
            },
            removeOnComplete: {
              age: 3600,
              count: 1000,
            },
            removeOnFail: {
              age: 86400,
            },
          },
        };
      },
    }),
    BullModule.registerQueue(
      { name: QUEUE_NAMES.OUTBOUND_CALLS },
      { name: QUEUE_NAMES.POST_CALL_PROCESSING },
    ),
  ],
  providers: [
    BullMqCallQueueAdapter,
    {
      provide: CALL_QUEUE_PORT,
      useExisting: BullMqCallQueueAdapter,
    },
    OutboundCallProcessor,
    PostCallProcessingProcessor,
  ],
  exports: [BullModule, BullMqCallQueueAdapter, CALL_QUEUE_PORT],
})
export class QueuesModule {}
