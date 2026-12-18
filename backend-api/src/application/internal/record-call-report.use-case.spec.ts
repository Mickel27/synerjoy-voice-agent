import { bogotaLocalToUtcDate } from '../../domain/compliance/law2300.policy';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import { RecordCallReportUseCase } from './record-call-report.use-case';

describe('RecordCallReportUseCase', () => {
  const repoMock: jest.Mocked<CallReportRepositoryPort> = {
    getDialerAuthorizationContext: jest.fn(),
    persistCallReport: jest.fn(),
    updateContactNextRetryAt: jest.fn(),
  };

  const stateMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
  };

  const limiterMock: jest.Mocked<ConcurrencyLimiterPort> = {
    acquire: jest.fn(),
    release: jest.fn(),
    getActiveCount: jest.fn(),
  };

  const queueMock: jest.Mocked<CallQueuePort> = {
    enqueueOutboundCall: jest.fn(),
    enqueuePostCallProcessing: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('releases concurrency lease, updates Redis state, and persists CDR/agreement/audit', async () => {
    stateMock.getState.mockResolvedValue({
      callId: 'call-1',
      tenantId: 'tenant-uuid',
      campaignId: 'camp-uuid',
      contactId: 'cnt-uuid',
      status: 'dialing',
      attempt: 1,
      updatedAt: '2026-12-15T15:00:00.000Z',
      metadata: {
        leaseId: 'lease-1',
        concurrencyResource: 'pool:shared:calls',
        destinationE164: '+573001234567',
      },
    });
    limiterMock.release.mockResolvedValue(true);
    repoMock.persistCallReport.mockResolvedValue({
      persisted: true,
      cdrCallId: 'cdr-1',
      negotiationId: 'neg-1',
      agreementId: 'agr-1',
      auditLogId: 'aud-1',
      tokenUsageCount: 2,
      contactAttemptsCount: 1,
      maxAttemptsPerContact: 3,
      contactIsDnc: false,
      enforceLaw2300: true,
    });

    const useCase = new RecordCallReportUseCase(
      repoMock,
      stateMock,
      limiterMock,
      queueMock,
      1_800_000,
      () => bogotaLocalToUtcDate(2026, 12, 15, 10, 0),
    );

    const res = await useCase.execute({
      callId: 'call-1',
      tenantId: 'tenant-uuid',
      agentType: 'intent',
      status: 'completed',
      amdResult: 'human',
      livekitRoomName: 'synerjoy-room-1',
      durationSeconds: 95,
      dispositionCode: 'PROMESA_PAGO',
      paymentAgreement: {
        agreedAmountCop: 1480000,
        discountPct: 20,
        installmentsCount: 1,
        firstDueDate: '2026-12-20',
      },
    });

    expect(res).toEqual({
      recorded: true,
      persisted: true,
      cdrCallId: 'cdr-1',
      negotiationId: 'neg-1',
      agreementId: 'agr-1',
      auditLogId: 'aud-1',
      tokenUsageCount: 2,
      leaseReleased: true,
      retryScheduled: false,
      retryReason: 'non_retryable_outcome',
      retryCallId: undefined,
      retryJobId: undefined,
      nextRetryAt: undefined,
    });
    expect(repoMock.updateContactNextRetryAt).toHaveBeenCalledWith(
      'tenant-uuid',
      'cnt-uuid',
      null,
    );
    expect(limiterMock.release).toHaveBeenCalledWith(
      { tenantId: 'tenant-uuid', resource: 'pool:shared:calls' },
      'lease-1',
    );
    expect(queueMock.enqueueOutboundCall).not.toHaveBeenCalled();
  });

  it('schedules a delayed retry inside the next legal Ley 2300 window on AMD voicemail', async () => {
    stateMock.getState.mockResolvedValue({
      callId: 'call-2',
      tenantId: 'tenant-uuid',
      campaignId: 'camp-uuid',
      contactId: 'cnt-uuid',
      status: 'dialing',
      attempt: 1,
      updatedAt: '2026-12-15T23:50:00.000Z',
      metadata: {
        leaseId: 'lease-2',
        concurrencyResource: 'pool:shared:calls',
        destinationE164: '+573001234567',
      },
    });
    limiterMock.release.mockResolvedValue(true);
    repoMock.persistCallReport.mockResolvedValue({
      persisted: true,
      cdrCallId: 'cdr-2',
      tokenUsageCount: 0,
      contactAttemptsCount: 1,
      maxAttemptsPerContact: 3,
      contactIsDnc: false,
      enforceLaw2300: true,
    });
    queueMock.enqueueOutboundCall.mockResolvedValue({
      jobId: 'retry-job-2',
      queueName: 'outbound-calls',
      deduplicated: false,
    });

    // 18:50 Bogota -> +30 min = 19:20 (outside weekday hours) -> pushed to next day 07:00 Bogota!
    const now = bogotaLocalToUtcDate(2026, 12, 15, 18, 50);
    const useCase = new RecordCallReportUseCase(
      repoMock,
      stateMock,
      limiterMock,
      queueMock,
      1_800_000,
      () => now,
    );

    const res = await useCase.execute({
      callId: 'call-2',
      tenantId: 'tenant-uuid',
      agentType: 'intent',
      status: 'voicemail',
      amdResult: 'machine',
      livekitRoomName: 'synerjoy-room-2',
      durationSeconds: 3,
    });

    expect(res.retryScheduled).toBe(true);
    expect(res.retryReason).toBe('voicemail_amd');
    expect(res.retryCallId).toBeDefined();
    expect(res.retryJobId).toBe('retry-job-2');
    expect(res.nextRetryAt).toBe(
      bogotaLocalToUtcDate(2026, 12, 16, 7, 0).toISOString(),
    );
    expect(repoMock.updateContactNextRetryAt).toHaveBeenCalledWith(
      'tenant-uuid',
      'cnt-uuid',
      bogotaLocalToUtcDate(2026, 12, 16, 7, 0),
    );
    expect(stateMock.setState).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: res.retryCallId,
        status: 'queued',
        attempt: 2,
        metadata: expect.objectContaining({
          retryOfCallId: 'call-2',
          retryReason: 'voicemail_amd',
        }),
      }),
    );
    expect(queueMock.enqueueOutboundCall).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationE164: '+573001234567',
        attempt: 2,
        metadata: expect.objectContaining({
          retryOfCallId: 'call-2',
          retryReason: 'voicemail_amd',
        }),
      }),
      expect.objectContaining({
        delayMs: expect.any(Number),
      }),
    );
  });

  it('persists inbound call report with sipHeaders, releases slot, and never schedules outbound retry', async () => {
    stateMock.getState.mockResolvedValue({
      callId: 'inbound-call-1',
      tenantId: 'tenant-uuid',
      campaignId: 'camp-uuid',
      contactId: 'cnt-uuid',
      status: 'in_progress',
      attempt: 1,
      updatedAt: '2026-12-16T22:00:00.000Z',
      metadata: {
        direction: 'inbound',
        fromNumber: '+573001234567',
        toNumber: '+576015550100',
        leaseId: 'lease-in-1',
        concurrencyResource: 'pool:shared:calls',
      },
    });
    limiterMock.release.mockResolvedValue(true);
    repoMock.persistCallReport.mockResolvedValue({
      persisted: true,
      cdrCallId: 'cdr-in-1',
      tokenUsageCount: 1,
      contactAttemptsCount: 0,
      maxAttemptsPerContact: 3,
      contactIsDnc: false,
      enforceLaw2300: true,
    });

    const useCase = new RecordCallReportUseCase(
      repoMock,
      stateMock,
      limiterMock,
      queueMock,
      1_800_000,
    );

    const res = await useCase.execute({
      callId: 'inbound-call-1',
      tenantId: 'tenant-uuid',
      agentType: 'intent',
      direction: 'inbound',
      status: 'completed',
      amdResult: 'human',
      livekitRoomName: 'inbound-_+573001234567_abc',
      durationSeconds: 62,
      sipHeaders: {
        'x-synerjoy-tenant': 'synerjoy-demo',
        'x-agent-type': 'intent',
      },
    });

    expect(res.recorded).toBe(true);
    expect(res.leaseReleased).toBe(true);
    expect(res.retryScheduled).toBe(false);
    expect(repoMock.persistCallReport).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'inbound',
        fromNumber: '+573001234567',
        toNumber: '+576015550100',
        sipHeaders: {
          'x-synerjoy-tenant': 'synerjoy-demo',
          'x-agent-type': 'intent',
        },
      }),
    );
    expect(queueMock.enqueueOutboundCall).not.toHaveBeenCalled();
  });

  it('skips retry on permanent SIP 404 failure and records reason', async () => {
    stateMock.getState.mockResolvedValue({
      callId: 'call-404',
      tenantId: 'tenant-uuid',
      campaignId: 'camp-uuid',
      contactId: 'cnt-uuid',
      status: 'dialing',
      attempt: 1,
      updatedAt: '2026-12-17T15:00:00.000Z',
      metadata: {
        destinationE164: '+573001234567',
      },
    });
    repoMock.persistCallReport.mockResolvedValue({
      persisted: true,
      cdrCallId: 'cdr-404',
      tokenUsageCount: 0,
      contactAttemptsCount: 1,
      maxAttemptsPerContact: 3,
      contactIsDnc: false,
      enforceLaw2300: true,
    });

    const useCase = new RecordCallReportUseCase(
      repoMock,
      stateMock,
      limiterMock,
      queueMock,
      1_800_000,
      () => bogotaLocalToUtcDate(2026, 12, 17, 10, 0),
    );

    const res = await useCase.execute({
      callId: 'call-404',
      tenantId: 'tenant-uuid',
      agentType: 'intent',
      status: 'failed',
      sipHangupCause: '404 Not Found',
      livekitRoomName: 'synerjoy-room-404',
      durationSeconds: 0,
    });

    expect(res.retryScheduled).toBe(false);
    expect(res.retryReason).toBe('permanent_sip_failure');
    expect(queueMock.enqueueOutboundCall).not.toHaveBeenCalled();
  });
});
