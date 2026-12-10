import { Module } from '@nestjs/common';
import { DispatchOutboundCallUseCase } from '../../application/calls/dispatch-outbound-call.use-case';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { CALL_STATE_STORE_PORT } from '../cache/redis.tokens';
import { CALL_QUEUE_PORT } from '../queues/queues.constants';
import { QueuesModule } from '../queues/queues.module';
import { CallsController } from './calls.controller';

@Module({
  imports: [QueuesModule],
  controllers: [CallsController],
  providers: [
    {
      provide: DispatchOutboundCallUseCase,
      inject: [CALL_STATE_STORE_PORT, CALL_QUEUE_PORT],
      useFactory: (
        callStateStore: CallStateStorePort,
        callQueue: CallQueuePort,
      ) => new DispatchOutboundCallUseCase(callStateStore, callQueue),
    },
  ],
})
export class CallsModule {}
