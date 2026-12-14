import { Module } from '@nestjs/common';
import { QueuesModule } from '../queues/queues.module';
import { LiveKitWebhookController } from './livekit-webhook.controller';

@Module({
  imports: [QueuesModule],
  controllers: [LiveKitWebhookController],
})
export class LiveKitWebhookModule {}
