import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { WebhookEvent } from 'livekit-server-sdk';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import {
  CALL_STATE_STORE_PORT,
  CONCURRENCY_LIMITER_PORT,
} from '../cache/redis.tokens';
import { MetricsService } from '../observability/metrics.service';
import { CALL_QUEUE_PORT } from '../queues/queues.constants';
import { LIVEKIT_WEBHOOK_RECEIVER } from './telephony.tokens';

export interface LiveKitWebhookReceiverLike {
  receive(body: string, authHeader?: string): Promise<WebhookEvent>;
}

interface CallMetadataPayload {
  callId?: string;
  tenantId?: string;
  campaignId?: string;
  contactId?: string;
  leaseId?: string;
  concurrencyResource?: string;
}

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function parseCallMetadata(raw?: string): CallMetadataPayload {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      callId: typeof parsed.callId === 'string' ? parsed.callId : undefined,
      tenantId:
        typeof parsed.tenantId === 'string' ? parsed.tenantId : undefined,
      campaignId:
        typeof parsed.campaignId === 'string' ? parsed.campaignId : undefined,
      contactId:
        typeof parsed.contactId === 'string' ? parsed.contactId : undefined,
      leaseId: typeof parsed.leaseId === 'string' ? parsed.leaseId : undefined,
      concurrencyResource:
        typeof parsed.concurrencyResource === 'string'
          ? parsed.concurrencyResource
          : undefined,
    };
  } catch {
    return {};
  }
}

@ApiTags('Webhooks')
@Controller('webhooks/livekit')
export class LiveKitWebhookController {
  private readonly logger = new Logger(LiveKitWebhookController.name);

  constructor(
    @Inject(LIVEKIT_WEBHOOK_RECEIVER)
    private readonly webhookReceiver: LiveKitWebhookReceiverLike | null,
    @Inject(CALL_STATE_STORE_PORT)
    private readonly callStateStore: CallStateStorePort,
    @Inject(CONCURRENCY_LIMITER_PORT)
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    @Inject(CALL_QUEUE_PORT)
    private readonly callQueue: CallQueuePort,
    private readonly metricsService: MetricsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Recibe y valida eventos webhook de LiveKit Cloud',
  })
  @ApiResponse({ status: 200, description: 'Evento procesado' })
  @ApiResponse({ status: 401, description: 'Firma JWT inválida' })
  async handleWebhook(
    @Req() req: RawBodyRequest,
    @Headers('authorization') authorization?: string,
  ): Promise<{ received: boolean; event: string }> {
    if (!this.webhookReceiver) {
      throw new ServiceUnavailableException(
        'LiveKit webhook receiver is not configured (missing LIVEKIT_API_KEY / LIVEKIT_API_SECRET)',
      );
    }

    const rawBody = req.rawBody
      ? req.rawBody.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : req.body
          ? JSON.stringify(req.body)
          : '';

    if (!rawBody) {
      this.metricsService.recordLiveKitWebhook('unknown', 'invalid');
      throw new BadRequestException('Empty webhook payload');
    }

    let event: WebhookEvent;
    try {
      event = await this.webhookReceiver.receive(rawBody, authorization);
    } catch (error) {
      this.metricsService.recordLiveKitWebhook('unknown', 'invalid');
      this.logger.warn(
        `Invalid LiveKit webhook signature: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new UnauthorizedException('Invalid LiveKit webhook signature');
    }

    const eventName = event.event || 'unknown';
    const roomName = event.room?.name;
    const participantMeta = parseCallMetadata(event.participant?.metadata);
    const roomMeta = parseCallMetadata(event.room?.metadata);
    const roomRef =
      roomName &&
      (!participantMeta.callId || !participantMeta.tenantId) &&
      (!roomMeta.callId || !roomMeta.tenantId) &&
      this.callStateStore.getRoomReference
        ? await this.callStateStore.getRoomReference(roomName)
        : null;

    const meta: CallMetadataPayload = {
      callId: participantMeta.callId ?? roomMeta.callId ?? roomRef?.callId,
      tenantId:
        participantMeta.tenantId ?? roomMeta.tenantId ?? roomRef?.tenantId,
      campaignId:
        participantMeta.campaignId ??
        roomMeta.campaignId ??
        roomRef?.campaignId,
      contactId:
        participantMeta.contactId ?? roomMeta.contactId ?? roomRef?.contactId,
      leaseId: participantMeta.leaseId ?? roomMeta.leaseId ?? roomRef?.leaseId,
      concurrencyResource:
        participantMeta.concurrencyResource ??
        roomMeta.concurrencyResource ??
        roomRef?.concurrencyResource,
    };

    if (eventName === 'participant_joined' && meta.tenantId && meta.callId) {
      await this.callStateStore.updateStatus(
        meta.tenantId,
        meta.callId,
        'in_progress',
        { roomName },
        { source: 'webhook', reason: 'participant_joined' },
      );
      this.metricsService.recordCallStateTransition('in_progress', 'webhook');
    } else if (
      (eventName === 'participant_left' || eventName === 'room_finished') &&
      meta.tenantId &&
      meta.callId
    ) {
      await this.callStateStore.updateStatus(
        meta.tenantId,
        meta.callId,
        'completed',
        { roomName },
        { source: 'webhook', reason: eventName },
      );
      this.metricsService.recordCallStateTransition('completed', 'webhook');

      const releaseResource =
        meta.concurrencyResource ??
        (meta.campaignId ? `campaign:${meta.campaignId}:calls` : undefined);
      if (releaseResource && meta.leaseId) {
        await this.concurrencyLimiter.release(
          {
            tenantId: meta.tenantId,
            resource: releaseResource,
          },
          meta.leaseId,
        );
      }

      if (meta.campaignId && meta.contactId) {
        await this.callQueue.enqueuePostCallProcessing(
          {
            callId: meta.callId,
            tenantId: meta.tenantId,
            campaignId: meta.campaignId,
            contactId: meta.contactId,
            roomName,
            endedReason: eventName,
          },
          {
            jobId: `postcall:${meta.tenantId}:${meta.callId}`,
          },
        );
      }
    }

    this.metricsService.recordLiveKitWebhook(eventName, 'processed');
    this.logger.log(
      `LiveKit webhook processed event=${eventName} room=${roomName ?? 'n/a'} callId=${meta.callId ?? 'n/a'}`,
    );

    return { received: true, event: eventName };
  }
}
