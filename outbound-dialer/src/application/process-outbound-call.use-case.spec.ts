import {
  ConcurrencyLimitExceededError,
  ProcessOutboundCallUseCase,
  RateLimitExceededError,
} from './process-outbound-call.use-case';
import { bogotaLocalToUtcDate } from '../domain/law2300.policy';
import { OutboundCallJobPayload } from '../domain/ports';

describe('ProcessOutboundCallUseCase', () => {
  const basePayload: OutboundCallJobPayload = {
    callId: 'call-001',
    tenantId: 'tenant-001',
    campaignId: 'camp-001',
    contactId: 'contact-001',
    destinationE164: '+573001234567',
    agentType: 'intent',
    metadata: { nombre_deudor: 'Carlos' },
  };

  function buildDeps(now = bogotaLocalToUtcDate(2026, 12, 15, 10, 0)) {
    const complianceClient = {
      authorizeOutboundCall: jest.fn().mockResolvedValue({
        allowed: true,
        policy: {
          maxConcurrency: 4,
          concurrencyMode: 'dynamic' as const,
          inboundPriority: true,
          enforceLaw2300: true,
          maxCallsPerSecond: 2,
          maxAttemptsPerContact: 3,
        },
        contactMetadata: { id_obligacion: 'OBL-123' },
      }),
    };
    const rateLimiter = {
      consumeSlot: jest.fn().mockResolvedValue({
        allowed: true,
        currentCps: 1,
        limit: 2,
      }),
    };
    const concurrencyLimiter = {
      acquire: jest.fn().mockResolvedValue({
        acquired: true,
        currentCount: 1,
        limit: 4,
        leaseId: 'lease-123',
      }),
      release: jest.fn().mockResolvedValue(true),
    };
    const callStateStore = {
      updateStatus: jest.fn().mockResolvedValue(null),
    };
    const telephony = {
      dispatchOutboundCall: jest.fn().mockResolvedValue({
        roomName: 'synerjoy-room-1',
        sipParticipantId: 'sip-1',
        dispatchId: 'disp-1',
      }),
    };
    const deferredScheduler = {
      scheduleDeferredCall: jest.fn().mockResolvedValue({
        jobId: 'deferred-job-1',
        delayMs: 3600000,
      }),
    };
    const metrics = {
      recordDispatch: jest.fn(),
      recordComplianceBlock: jest.fn(),
      recordConcurrencyRejection: jest.fn(),
      recordCpsRejection: jest.fn(),
    };
    const logger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const useCase = new ProcessOutboundCallUseCase(
      complianceClient,
      rateLimiter,
      concurrencyLimiter,
      callStateStore,
      telephony,
      deferredScheduler,
      metrics,
      {
        maxConcurrency: 4,
        concurrencyMode: 'dynamic',
        inboundPriority: true,
        inboundReservedSlots: 0,
        maxCallsPerSecond: 1,
        enforceLaw2300: true,
        telephonyProvider: 'mock',
      },
      logger,
      () => now,
    );

    return {
      useCase,
      complianceClient,
      rateLimiter,
      concurrencyLimiter,
      callStateStore,
      telephony,
      deferredScheduler,
      metrics,
    };
  }

  it('dispatches outbound call inside Ley 2300 window using shared concurrency pool', async () => {
    const deps = buildDeps();
    const res = await deps.useCase.execute(basePayload, 0);

    expect(res).toEqual({
      callId: 'call-001',
      status: 'dialing',
      leaseId: 'lease-123',
      concurrencyResource: 'pool:shared:calls',
      roomName: 'synerjoy-room-1',
      sipParticipantId: 'sip-1',
      dispatchId: 'disp-1',
    });

    expect(deps.concurrencyLimiter.acquire).toHaveBeenCalledWith(
      { tenantId: 'tenant-001', resource: 'pool:shared:calls' },
      4,
    );
    expect(deps.telephony.dispatchOutboundCall).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          id_obligacion: 'OBL-123',
          nombre_deudor: 'Carlos',
          leaseId: 'lease-123',
          concurrencyResource: 'pool:shared:calls',
        }),
      }),
    );
    expect(deps.callStateStore.updateStatus).toHaveBeenCalledWith(
      'tenant-001',
      'call-001',
      'dialing',
      expect.objectContaining({ roomName: 'synerjoy-room-1', attempt: 1 }),
    );
  });

  it('uses dedicated 2+2 agent pool when tenant policy is fixed_2_2', async () => {
    const deps = buildDeps();
    deps.complianceClient.authorizeOutboundCall.mockResolvedValue({
      allowed: true,
      policy: {
        maxConcurrency: 4,
        concurrencyMode: 'fixed_2_2',
        inboundPriority: true,
        enforceLaw2300: true,
        maxCallsPerSecond: 2,
        maxAttemptsPerContact: 3,
      },
    });

    const res = await deps.useCase.execute({ ...basePayload, agentType: 'rag' });
    expect(res.status).toBe('dialing');
    expect(deps.concurrencyLimiter.acquire).toHaveBeenCalledWith(
      { tenantId: 'tenant-001', resource: 'pool:agent:rag' },
      2,
    );
  });

  it('permanently blocks DNC contacts without dispatching or deferring', async () => {
    const deps = buildDeps();
    deps.complianceClient.authorizeOutboundCall.mockResolvedValue({
      allowed: false,
      reason: 'dnc_blocked',
      retryable: false,
      detail: 'Contact is on DNC list',
    });

    const res = await deps.useCase.execute(basePayload);
    expect(res).toEqual({
      callId: 'call-001',
      status: 'blocked',
      reason: 'dnc_blocked',
      detail: 'Contact is on DNC list',
    });
    expect(deps.telephony.dispatchOutboundCall).not.toHaveBeenCalled();
    expect(deps.deferredScheduler.scheduleDeferredCall).not.toHaveBeenCalled();
    expect(deps.callStateStore.updateStatus).toHaveBeenCalledWith(
      'tenant-001',
      'call-001',
      'blocked',
      expect.any(Object),
    );
  });

  it('defers calls outside Ley 2300 hours via local defense-in-depth guard', async () => {
    // Domingo 10am Bogota
    const sunday = bogotaLocalToUtcDate(2026, 12, 20, 10, 0);
    const deps = buildDeps(sunday);

    const res = await deps.useCase.execute(basePayload);
    expect(res.status).toBe('deferred');
    expect(deps.deferredScheduler.scheduleDeferredCall).toHaveBeenCalledTimes(1);
    expect(deps.telephony.dispatchOutboundCall).not.toHaveBeenCalled();
    expect(deps.metrics.recordComplianceBlock).toHaveBeenCalledWith(
      'tenant-001',
      'sunday_blocked',
    );
  });

  it('throws retryable RateLimitExceededError when CPS is exhausted', async () => {
    const deps = buildDeps();
    deps.rateLimiter.consumeSlot.mockResolvedValue({
      allowed: false,
      currentCps: 2,
      limit: 2,
    });

    await expect(deps.useCase.execute(basePayload)).rejects.toThrow(
      RateLimitExceededError,
    );
    expect(deps.metrics.recordCpsRejection).toHaveBeenCalledWith(
      'tenant-001',
      'camp-001',
    );
    expect(deps.concurrencyLimiter.acquire).not.toHaveBeenCalled();
  });

  it('throws retryable ConcurrencyLimitExceededError when pool is full', async () => {
    const deps = buildDeps();
    deps.concurrencyLimiter.acquire.mockResolvedValue({
      acquired: false,
      currentCount: 4,
      limit: 4,
    });

    await expect(deps.useCase.execute(basePayload)).rejects.toThrow(
      ConcurrencyLimitExceededError,
    );
    expect(deps.metrics.recordConcurrencyRejection).toHaveBeenCalledWith(
      'tenant-001',
      'pool:shared:calls',
    );
  });

  it('releases concurrency lease and marks failed if telephony dispatch throws', async () => {
    const deps = buildDeps();
    deps.telephony.dispatchOutboundCall.mockRejectedValue(
      new Error('SIP trunk unavailable'),
    );

    await expect(deps.useCase.execute(basePayload)).rejects.toThrow(
      'SIP trunk unavailable',
    );
    expect(deps.concurrencyLimiter.release).toHaveBeenCalledWith(
      { tenantId: 'tenant-001', resource: 'pool:shared:calls' },
      'lease-123',
    );
    expect(deps.callStateStore.updateStatus).toHaveBeenCalledWith(
      'tenant-001',
      'call-001',
      'failed',
      expect.objectContaining({ error: 'SIP trunk unavailable' }),
    );
  });
});
