import { Job } from 'bullmq';
import { PostCallProcessingJobPayload } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { PostCallProcessingProcessor } from './post-call-processing.processor';

describe('PostCallProcessingProcessor', () => {
  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const processor = new PostCallProcessingProcessor(callStateStoreMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('updates call state to completed with roomName', async () => {
    const job = {
      data: {
        callId: 'call-101',
        tenantId: 'tenant-1',
        campaignId: 'camp-1',
        roomName: 'synerjoy-room-101',
        endedReason: 'participant_left',
        durationSeconds: 95,
      },
    } as Job<PostCallProcessingJobPayload>;

    await processor.process(job);

    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      'tenant-1',
      'call-101',
      'completed',
      { roomName: 'synerjoy-room-101' },
      { source: 'post_call_worker', reason: 'participant_left' },
    );
  });

  it('handles payloads without optional durationSeconds', async () => {
    const job = {
      data: {
        callId: 'call-102',
        tenantId: 'tenant-1',
        campaignId: 'camp-2',
        roomName: 'synerjoy-room-102',
        endedReason: 'room_finished',
      },
    } as Job<PostCallProcessingJobPayload>;

    await processor.process(job);

    expect(callStateStoreMock.updateStatus).toHaveBeenCalledWith(
      'tenant-1',
      'call-102',
      'completed',
      { roomName: 'synerjoy-room-102' },
      { source: 'post_call_worker', reason: 'room_finished' },
    );
  });
});
