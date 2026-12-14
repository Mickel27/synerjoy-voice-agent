import { Queue } from 'bullmq';
import {
  OutboundCallJobPayload,
  PostCallProcessingJobPayload,
} from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { BullMqCallQueueAdapter } from './bullmq-call-queue.adapter';
import { JOB_NAMES, QUEUE_NAMES } from './queues.constants';

describe('BullMqCallQueueAdapter', () => {
  const outboundQueueMock = {
    add: jest.fn(),
  };
  const postCallQueueMock = {
    add: jest.fn(),
  };
  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const adapter = new BullMqCallQueueAdapter(
    outboundQueueMock as unknown as Queue<OutboundCallJobPayload>,
    postCallQueueMock as unknown as Queue<PostCallProcessingJobPayload>,
    callStateStoreMock,
  );

  const outboundPayload: OutboundCallJobPayload = {
    callId: 'call-100',
    tenantId: 't-1',
    campaignId: 'camp-1',
    contactId: 'contact-1',
    destinationE164: '+573001234567',
    agentType: 'rag',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('enqueues an outbound call and initializes queued state in Redis', async () => {
    callStateStoreMock.acquireIdempotencyKey.mockResolvedValue(true);
    outboundQueueMock.add.mockResolvedValue({ id: 'outbound-call-100' });

    const result = await adapter.enqueueOutboundCall(outboundPayload, {
      delayMs: 2000,
      priority: 1,
    });

    expect(result).toEqual({
      jobId: 'outbound-call-100',
      queueName: QUEUE_NAMES.OUTBOUND_CALLS,
      deduplicated: false,
    });
    expect(callStateStoreMock.setState).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-100',
        tenantId: 't-1',
        status: 'queued',
        attempt: 0,
      }),
    );
    expect(outboundQueueMock.add).toHaveBeenCalledWith(
      JOB_NAMES.DISPATCH_OUTBOUND_CALL,
      outboundPayload,
      expect.objectContaining({
        jobId: 'outbound-call-100',
        delay: 2000,
        priority: 1,
      }),
    );
  });

  it('deduplicates repeated outbound call enqueue requests', async () => {
    callStateStoreMock.acquireIdempotencyKey.mockResolvedValue(false);

    const result = await adapter.enqueueOutboundCall(outboundPayload);

    expect(result).toEqual({
      jobId: 'outbound-call-100',
      queueName: QUEUE_NAMES.OUTBOUND_CALLS,
      deduplicated: true,
    });
    expect(callStateStoreMock.setState).not.toHaveBeenCalled();
    expect(outboundQueueMock.add).not.toHaveBeenCalled();
  });

  it('enqueues post-call processing jobs', async () => {
    callStateStoreMock.acquireIdempotencyKey.mockResolvedValue(true);
    postCallQueueMock.add.mockResolvedValue({ id: 'post-call-call-100' });

    const payload: PostCallProcessingJobPayload = {
      callId: 'call-100',
      tenantId: 't-1',
      campaignId: 'camp-1',
      contactId: 'contact-1',
      endedReason: 'completed',
      durationSeconds: 95,
    };

    const result = await adapter.enqueuePostCallProcessing(payload);

    expect(result).toEqual({
      jobId: 'post-call-call-100',
      queueName: QUEUE_NAMES.POST_CALL_PROCESSING,
      deduplicated: false,
    });
    expect(postCallQueueMock.add).toHaveBeenCalledWith(
      JOB_NAMES.PROCESS_POST_CALL,
      payload,
      expect.objectContaining({ jobId: 'post-call-call-100' }),
    );
  });
});
