import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { OutboundCallJobPayload } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import { TelephonyPort } from '../../domain/ports/telephony.port';
import { EnvConfig } from '../config/env.schema';
import { MetricsService } from '../observability/metrics.service';
import {
  ConcurrencyLimitExceededError,
  OutboundCallProcessor,
} from './outbound-call.processor';

describe('OutboundCallProcessor', () => {
  const concurrencyLimiterMock: jest.Mocked<ConcurrencyLimiterPort> = {
    acquire: jest.fn(),
    release: jest.fn(),
    getActiveCount: jest.fn(),
  };

  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const telephonyMock: jest.Mocked<TelephonyPort> = {
    dispatchOutboundCall: jest.fn(),
  };

  const metricsService = new MetricsService();
  const recordDispatchSpy = jest.spyOn(metricsService, 'recordCallDispatch');
  const recordRejectionSpy = jest.spyOn(
    metricsService,
    'recordConcurrencyRejection',
  );

  const configMock = {
    get: jest.fn((key: keyof EnvConfig) => {
      if (key === 'CALL_MAX_CONCURRENCY_DEFAULT') return 5;
      if (key === 'TELEPHONY_PROVIDER') return 'livekit';
      return undefined;
    }),
  } as unknown as ConfigService<EnvConfig, true>;

  const processor = new OutboundCallProcessor(
    concurrencyLimiterMock,
    callStateStoreMock,
    telephonyMock,
    metricsService,
    configMock,
  );

  const createJob = (
    overrides?: Partial<OutboundCallJobPayload>,
  ): Job<OutboundCallJobPayload> =>
    ({
      id: 'job-1',
      attemptsMade: 0,
      data: {
        callId: 'call-1',
        tenantId: 't-1',
        campaignId: 'camp-1',
        contactId: 'contact-1',
        destinationE164: '+573001234567',
        agentType: 'intent',
        ...overrides,
      },
    }) as unknown as Job<OutboundCallJobPayload>;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('acquires lease, dispatches call via TelephonyPort, and updates call state to dialing', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 5,
      leaseId: 'lease-1',
    });
    telephonyMock.dispatchOutboundCall.mockResolvedValue({
      roomName: 'synerjoy-camp-1-call-1-abc123',
      sipParticipantId: 'PA_123',
      dispatchId: 'AD_456',
    });

    const result = await processor.process(
      createJob({ metadata: { nombre_deudor: 'Carlos' } }),
    );

    expect(result).toEqual({
      callId: 'call-1',
      status: 'dialing',
      leaseId: 'lease-1',
      roomName: 'synerjoy-camp-1-call-1-abc123',
      sipParticipantId: 'PA_123',
      dispatchId: 'AD_456',
    });
    expect(telephonyMock.dispatchOutboundCall).toHaveBeenCalledWith({
      callId: 'call-1',
      tenantId: 't-1',
      campaignId: 'camp-1',
      contactId: 'contact-1',
      destinationE164: '+573001234567',
      agentType: 'intent',
      metadata: {
        nombre_deudor: 'Carlos',
        leaseId: 'lease-1',
      },
    });
    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      't-1',
      'call-1',
      'dialing',
      { attempt: 1, roomName: 'synerjoy-camp-1-call-1-abc123' },
    );
    expect(recordDispatchSpy).toHaveBeenCalledWith(
      'livekit',
      'intent',
      'success',
      expect.any(Number),
    );
  });

  it('throws ConcurrencyLimitExceededError and records metric when campaign concurrency is full', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: false,
      currentCount: 3,
      limit: 3,
    });

    await expect(
      processor.process(createJob({ maxConcurrency: 3 })),
    ).rejects.toThrow(ConcurrencyLimitExceededError);

    expect(telephonyMock.dispatchOutboundCall).not.toHaveBeenCalled();
    expect(callStateStoreMock.updateStatus).not.toHaveBeenCalled();
    expect(recordRejectionSpy).toHaveBeenCalledWith('t-1', 'camp-1');
  });

  it('releases lease, marks call failed, and records error metric if telephony dispatch throws', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 5,
      leaseId: 'lease-9',
    });
    telephonyMock.dispatchOutboundCall.mockRejectedValue(
      new Error('SIP trunk unavailable'),
    );

    await expect(processor.process(createJob())).rejects.toThrow(
      'SIP trunk unavailable',
    );

    expect(concurrencyLimiterMock.release).toHaveBeenCalledWith(
      { tenantId: 't-1', resource: 'campaign:camp-1:calls' },
      'lease-9',
    );
    expect(callStateStoreMock.updateStatus).toHaveBeenLastCalledWith(
      't-1',
      'call-1',
      'failed',
      expect.objectContaining({
        attempt: 1,
        error: 'SIP trunk unavailable',
      }),
    );
    expect(recordDispatchSpy).toHaveBeenCalledWith(
      'livekit',
      'intent',
      'error',
      expect.any(Number),
    );
  });
});
