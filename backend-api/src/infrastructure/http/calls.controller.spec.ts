import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  DispatchOutboundCallUseCase,
  DuplicateDispatchError,
  InvalidDestinationPhoneError,
} from '../../application/calls/dispatch-outbound-call.use-case';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { CallsController } from './calls.controller';

describe('CallsController', () => {
  const useCaseMock = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<DispatchOutboundCallUseCase>;

  const callStateStoreMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const controller = new CallsController(useCaseMock, callStateStoreMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('maps InvalidDestinationPhoneError to BadRequestException', async () => {
    useCaseMock.execute.mockRejectedValue(
      new InvalidDestinationPhoneError('bad phone'),
    );

    await expect(
      controller.enqueueOutbound({
        tenantId: 't-1',
        campaignId: 'c-1',
        contactId: 'ct-1',
        destinationE164: '123',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('maps DuplicateDispatchError to ConflictException', async () => {
    useCaseMock.execute.mockRejectedValue(new DuplicateDispatchError('idem-1'));

    await expect(
      controller.enqueueOutbound({
        tenantId: 't-1',
        campaignId: 'c-1',
        contactId: 'ct-1',
        destinationE164: '+573001234567',
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('returns call state or throws NotFoundException', async () => {
    callStateStoreMock.getState.mockResolvedValueOnce({
      callId: 'call-1',
      tenantId: 't-1',
      campaignId: 'c-1',
      contactId: 'ct-1',
      status: 'dialing',
      attempt: 1,
      updatedAt: '2026-12-10T18:50:00.000Z',
      roomName: 'mock-synerjoy-call-1-12345678',
    });

    const state = await controller.getCallState('t-1', 'call-1');
    expect(state.status).toBe('dialing');

    callStateStoreMock.getState.mockResolvedValueOnce(null);
    await expect(controller.getCallState('t-1', 'missing')).rejects.toThrow(
      NotFoundException,
    );
  });
});
