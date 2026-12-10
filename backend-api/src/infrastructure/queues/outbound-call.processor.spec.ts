import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { OutboundCallJobPayload } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import { EnvConfig } from '../config/env.schema';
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

  const configMock = {
    get: jest.fn().mockReturnValue(5),
  } as unknown as ConfigService<EnvConfig, true>;

  const processor = new OutboundCallProcessor(
    concurrencyLimiterMock,
    callStateStoreMock,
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

  it('acquires concurrency lease and transitions call state to dialing', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 5,
      leaseId: 'lease-1',
    });

    const result = await processor.process(createJob());

    expect(result).toEqual({
      callId: 'call-1',
      status: 'dialing',
      leaseId: 'lease-1',
    });
    expect(concurrencyLimiterMock.acquire).toHaveBeenCalledWith(
      { tenantId: 't-1', resource: 'campaign:camp-1:calls' },
      5,
    );
    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      't-1',
      'call-1',
      'dialing',
      { attempt: 1 },
    );
  });

  it('throws ConcurrencyLimitExceededError when campaign concurrency is full', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: false,
      currentCount: 3,
      limit: 3,
    });

    await expect(
      processor.process(createJob({ maxConcurrency: 3 })),
    ).rejects.toThrow(ConcurrencyLimitExceededError);

    expect(callStateStoreMock.updateStatus).not.toHaveBeenCalled();
  });

  it('releases lease and marks call failed if state update throws', async () => {
    concurrencyLimiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 5,
      leaseId: 'lease-9',
    });
    callStateStoreMock.updateStatus
      .mockRejectedValueOnce(new Error('Redis write error'))
      .mockResolvedValueOnce(null);

    await expect(processor.process(createJob())).rejects.toThrow(
      'Redis write error',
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
        error: 'Redis write error',
      }),
    );
  });
});
