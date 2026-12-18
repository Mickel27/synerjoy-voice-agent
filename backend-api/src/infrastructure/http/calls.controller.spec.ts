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
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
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

  const getCallTraceMock = jest.fn();
  const callReportRepoMock: jest.Mocked<CallReportRepositoryPort> = {
    getDialerAuthorizationContext: jest.fn(),
    persistCallReport: jest.fn(),
    getCallTrace: getCallTraceMock,
  };

  const controller = new CallsController(
    useCaseMock,
    callStateStoreMock,
    callReportRepoMock,
  );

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

  it('returns combined liveState + persisted call trace or throws NotFoundException', async () => {
    callStateStoreMock.getState.mockResolvedValueOnce({
      callId: 'call-trace-1',
      tenantId: 't-1',
      campaignId: 'c-1',
      contactId: 'ct-1',
      status: 'voicemail',
      attempt: 1,
      updatedAt: '2026-12-17T15:00:00.000Z',
      transitions: [
        {
          from: 'dialing',
          to: 'voicemail',
          at: '2026-12-17T15:00:00.000Z',
          source: 'voicebot_report',
        },
      ],
    });
    getCallTraceMock.mockResolvedValueOnce(null);

    const trace = await controller.getCallTrace('t-1', 'call-trace-1');
    expect(trace.liveState?.status).toBe('voicemail');
    expect(trace.liveState?.transitions).toHaveLength(1);
    expect(trace.persisted).toBeNull();

    callStateStoreMock.getState.mockResolvedValueOnce(null);
    getCallTraceMock.mockResolvedValueOnce(null);
    await expect(controller.getCallTrace('t-1', 'missing')).rejects.toThrow(
      NotFoundException,
    );
  });
});
