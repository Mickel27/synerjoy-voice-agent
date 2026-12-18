import { AuthorizeDialerCallUseCase } from '../../application/internal/authorize-dialer-call.use-case';
import { RecordCallReportUseCase } from '../../application/internal/record-call-report.use-case';
import { ResolveInboundCallUseCase } from '../../application/internal/resolve-inbound-call.use-case';
import { InternalController } from './internal.controller';

describe('InternalController', () => {
  const authorizeMock = {
    execute: jest.fn(),
  } as unknown as AuthorizeDialerCallUseCase;

  const reportMock = {
    execute: jest.fn(),
  } as unknown as RecordCallReportUseCase;

  const resolveInboundMock = {
    execute: jest.fn(),
  } as unknown as ResolveInboundCallUseCase;

  const controller = new InternalController(
    authorizeMock,
    reportMock,
    resolveInboundMock,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('delegates /internal/dialer/authorize to AuthorizeDialerCallUseCase', async () => {
    (authorizeMock.execute as jest.Mock).mockResolvedValue({ allowed: true });

    const res = await controller.authorizeDialer({
      callId: 'c1',
      tenantId: 't1',
      campaignId: 'camp1',
      contactId: 'cnt1',
      destinationE164: '+573001234567',
      agentType: 'intent',
    });

    expect(res).toEqual({ allowed: true });
    expect(authorizeMock.execute).toHaveBeenCalledTimes(1);
  });

  it('delegates /internal/calls/:callId/report to RecordCallReportUseCase with callId param', async () => {
    (reportMock.execute as jest.Mock).mockResolvedValue({
      recorded: true,
      persisted: true,
      tokenUsageCount: 1,
      leaseReleased: true,
      retryScheduled: false,
    });

    const res = await controller.reportCall('call-99', {
      tenantId: 't1',
      agentType: 'intent',
      status: 'completed',
      livekitRoomName: 'room-99',
      durationSeconds: 45,
    });

    expect(res.recorded).toBe(true);
    expect(reportMock.execute).toHaveBeenCalledWith(
      expect.objectContaining({ callId: 'call-99', livekitRoomName: 'room-99' }),
    );
  });

  it('delegates /internal/inbound/resolve to ResolveInboundCallUseCase', async () => {
    (resolveInboundMock.execute as jest.Mock).mockResolvedValue({
      accepted: true,
      callId: 'inbound-1',
      direction: 'inbound',
    });

    const res = await controller.resolveInbound({
      roomName: 'inbound-_+573001234567_abc',
      fromNumber: '+573001234567',
      toNumber: '+576015550100',
    });

    expect(res.accepted).toBe(true);
    expect(resolveInboundMock.execute).toHaveBeenCalledWith(
      expect.objectContaining({ roomName: 'inbound-_+573001234567_abc' }),
    );
  });
});
