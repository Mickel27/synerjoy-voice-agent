import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import {
  DispatchOutboundCallUseCase,
  DuplicateDispatchError,
  InvalidDestinationPhoneError,
} from './dispatch-outbound-call.use-case';

describe('DispatchOutboundCallUseCase', () => {
  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const callQueueMock: jest.Mocked<CallQueuePort> = {
    enqueueOutboundCall: jest.fn(),
    enqueuePostCallProcessing: jest.fn(),
  };

  const useCase = new DispatchOutboundCallUseCase(
    callStateStoreMock,
    callQueueMock,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('validates phone, sets queued state, and enqueues outbound call', async () => {
    callStateStoreMock.acquireIdempotencyKey.mockResolvedValue(true);
    callQueueMock.enqueueOutboundCall.mockResolvedValue({
      jobId: 'outbound:t-1:call-1',
      queueName: 'outbound-calls',
      deduplicated: false,
    });

    const result = await useCase.execute({
      callId: 'call-1',
      tenantId: 't-1',
      campaignId: 'camp-1',
      contactId: 'contact-1',
      destinationE164: '+57 300 123-4567',
      agentType: 'intent',
      idempotencyKey: 'idem-1',
      metadata: { nombre_deudor: 'Carlos' },
    });

    expect(result).toEqual({
      callId: 'call-1',
      jobId: 'outbound:t-1:call-1',
      queueName: 'outbound-calls',
      deduplicated: false,
      status: 'queued',
      maskedDestination: '+5730*****67',
    });
    expect(callStateStoreMock.setState).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-1',
        tenantId: 't-1',
        status: 'queued',
        attempt: 0,
      }),
    );
    expect(callQueueMock.enqueueOutboundCall).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-1',
        destinationE164: '+573001234567',
        agentType: 'intent',
      }),
    );
  });

  it('rejects non-Colombian or malformed E.164 phone numbers', async () => {
    await expect(
      useCase.execute({
        tenantId: 't-1',
        campaignId: 'camp-1',
        contactId: 'contact-1',
        destinationE164: '3001234567',
        agentType: 'intent',
      }),
    ).rejects.toThrow(InvalidDestinationPhoneError);

    expect(callStateStoreMock.setState).not.toHaveBeenCalled();
    expect(callQueueMock.enqueueOutboundCall).not.toHaveBeenCalled();
  });

  it('throws DuplicateDispatchError when idempotencyKey is already used', async () => {
    callStateStoreMock.acquireIdempotencyKey.mockResolvedValue(false);

    await expect(
      useCase.execute({
        tenantId: 't-1',
        campaignId: 'camp-1',
        contactId: 'contact-1',
        destinationE164: '+573001234567',
        agentType: 'rag',
        idempotencyKey: 'idem-dup',
      }),
    ).rejects.toThrow(DuplicateDispatchError);

    expect(callQueueMock.enqueueOutboundCall).not.toHaveBeenCalled();
  });
});
