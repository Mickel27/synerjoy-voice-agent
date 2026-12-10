import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { WebhookEvent } from 'livekit-server-sdk';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import { MetricsService } from '../observability/metrics.service';
import {
  LiveKitWebhookController,
  LiveKitWebhookReceiverLike,
} from './livekit-webhook.controller';

describe('LiveKitWebhookController', () => {
  const receiverMock: jest.Mocked<LiveKitWebhookReceiverLike> = {
    receive: jest.fn(),
  };

  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const concurrencyLimiterMock: jest.Mocked<ConcurrencyLimiterPort> = {
    acquire: jest.fn(),
    release: jest.fn(),
    getActiveCount: jest.fn(),
  };

  const callQueueMock: jest.Mocked<CallQueuePort> = {
    enqueueOutboundCall: jest.fn(),
    enqueuePostCallProcessing: jest.fn(),
  };

  const metricsService = new MetricsService();

  const controller = new LiveKitWebhookController(
    receiverMock,
    callStateStoreMock,
    concurrencyLimiterMock,
    callQueueMock,
    metricsService,
  );

  const buildReq = (payload: string) =>
    ({
      rawBody: Buffer.from(payload, 'utf8'),
    }) as Request & { rawBody?: Buffer };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws ServiceUnavailableException when receiver is not configured', async () => {
    const unconfiguredController = new LiveKitWebhookController(
      null,
      callStateStoreMock,
      concurrencyLimiterMock,
      callQueueMock,
      metricsService,
    );

    await expect(
      unconfiguredController.handleWebhook(buildReq('{}'), 'Bearer token'),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws UnauthorizedException when JWT verification fails', async () => {
    receiverMock.receive.mockRejectedValue(new Error('invalid signature'));

    await expect(
      controller.handleWebhook(buildReq('{"event":"room_started"}'), 'bad'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('updates call state to in_progress on participant_joined', async () => {
    receiverMock.receive.mockResolvedValue({
      event: 'participant_joined',
      room: { name: 'synerjoy-room-1' },
      participant: {
        metadata: JSON.stringify({
          callId: 'call-1',
          tenantId: 'tenant-1',
        }),
      },
    } as unknown as WebhookEvent);

    const res = await controller.handleWebhook(
      buildReq('{"event":"participant_joined"}'),
      'Bearer valid',
    );

    expect(res).toEqual({ received: true, event: 'participant_joined' });
    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      'tenant-1',
      'call-1',
      'in_progress',
      { roomName: 'synerjoy-room-1' },
    );
  });

  it('marks completed, releases concurrency lease, and enqueues post-call on participant_left', async () => {
    receiverMock.receive.mockResolvedValue({
      event: 'participant_left',
      room: { name: 'synerjoy-room-1' },
      participant: {
        metadata: JSON.stringify({
          callId: 'call-1',
          tenantId: 'tenant-1',
          campaignId: 'camp-1',
          contactId: 'contact-1',
          leaseId: 'lease-42',
        }),
      },
    } as unknown as WebhookEvent);

    const res = await controller.handleWebhook(
      buildReq('{"event":"participant_left"}'),
      'Bearer valid',
    );

    expect(res).toEqual({ received: true, event: 'participant_left' });
    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      'tenant-1',
      'call-1',
      'completed',
      { roomName: 'synerjoy-room-1' },
    );
    expect(concurrencyLimiterMock.release).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', resource: 'campaign:camp-1:calls' },
      'lease-42',
    );
    expect(callQueueMock.enqueuePostCallProcessing).toHaveBeenCalledWith(
      {
        callId: 'call-1',
        tenantId: 'tenant-1',
        campaignId: 'camp-1',
        contactId: 'contact-1',
        roomName: 'synerjoy-room-1',
        endedReason: 'participant_left',
      },
      { jobId: 'postcall:tenant-1:call-1' },
    );
  });
});
