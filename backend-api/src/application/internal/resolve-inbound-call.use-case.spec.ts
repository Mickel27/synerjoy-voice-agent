import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import {
  ResolveInboundCallMetrics,
  ResolveInboundCallUseCase,
} from './resolve-inbound-call.use-case';

describe('ResolveInboundCallUseCase', () => {
  const resolveInboundContextMock = jest.fn();
  const repoMock: CallReportRepositoryPort = {
    getDialerAuthorizationContext: jest.fn(),
    resolveInboundCallContext: resolveInboundContextMock,
    persistCallReport: jest.fn(),
  };

  const stateMock: jest.Mocked<CallStateStorePort> = {
    setState: jest.fn(),
    getState: jest.fn(),
    updateStatus: jest.fn(),
    deleteState: jest.fn(),
    acquireIdempotencyKey: jest.fn(),
    setRoomReference: jest.fn(),
    getRoomReference: jest.fn(),
  };

  const limiterMock: jest.Mocked<ConcurrencyLimiterPort> = {
    acquire: jest.fn(),
    release: jest.fn(),
    getActiveCount: jest.fn(),
  };

  const metricsMock: jest.Mocked<ResolveInboundCallMetrics> = {
    recordInboundCallResolved: jest.fn(),
    recordConcurrencyRejection: jest.fn(),
  };

  const defaults = {
    maxConcurrency: 4,
    concurrencyMode: 'dynamic' as const,
    inboundPriority: true,
    inboundReservedSlots: 1,
    callStateTtlSeconds: 3600,
    defaultTenantSlug: 'synerjoy-demo',
    intentAgentName: 'synerjoy-cobranza-agent',
    ragAgentName: 'synerjoy-voicebot-rag',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resolves tenant, caller contact, RAG routing from SIP header, acquires shared slot, and stores room ref', async () => {
    resolveInboundContextMock.mockResolvedValue({
      tenant: {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'synerjoy-demo',
        name: 'Synerjoy BPO (Piloto)',
        maxConcurrency: 4,
        concurrencyMode: 'dynamic',
        inboundPriority: true,
      },
      agent: {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'rag',
        livekitAgentName: 'synerjoy-voicebot-rag',
      },
      campaignId: '33333333-3333-4333-8333-333333333333',
      contact: {
        id: '44444444-4444-4444-8444-444444444444',
        campaignId: '33333333-3333-4333-8333-333333333333',
        isDnc: false,
        metadata: {
          id_obligacion: 'OBL-2026-88412',
          nombre_deudor: 'Carlos Andrés Gómez',
          cedula_ultimos_4: '8912',
          saldo_total_cop: '1850000',
          piso_minimo_quita_cop: '1480000',
          dias_mora: '38',
        },
      },
    });
    limiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 4,
      leaseId: 'lease-inbound-1',
    });

    const useCase = new ResolveInboundCallUseCase(
      repoMock,
      stateMock,
      limiterMock,
      defaults,
      metricsMock,
      () => 'call-inbound-uuid',
      () => new Date('2026-12-16T22:00:00.000Z'),
    );

    const res = await useCase.execute({
      roomName: 'inbound-room-1',
      fromNumber: 'sip:+573001234567@pstn.twilio.com',
      toNumber: '+14155550100',
      livekitSipCallId: 'SCL_123',
      sipHeaders: {
        'sip.h.X-Agent-Type': 'rag',
        'sip.h.X-Synerjoy-Tenant': 'synerjoy-demo',
      },
    });

    expect(res.accepted).toBe(true);
    expect(res.callId).toBe('call-inbound-uuid');
    expect(res.direction).toBe('inbound');
    expect(res.agentType).toBe('rag');
    expect(res.livekitAgentName).toBe('synerjoy-voicebot-rag');
    expect(res.routingReason).toBe('sip_header');
    expect(res.callerIdentified).toBe(true);
    expect(res.fromNumber).toBe('+573001234567');
    expect(res.toNumber).toBe('+14155550100');
    expect(res.leaseId).toBe('lease-inbound-1');
    // Inbound uses full shared pool (4), not restricted by outbound reservation
    expect(limiterMock.acquire).toHaveBeenCalledWith(
      {
        tenantId: '11111111-1111-4111-8111-111111111111',
        resource: 'pool:shared:calls',
      },
      4,
      3600,
    );
    expect(stateMock.setState).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-inbound-uuid',
        status: 'in_progress',
        roomName: 'inbound-room-1',
      }),
      3600,
    );
    expect(stateMock.setRoomReference).toHaveBeenCalledWith(
      'inbound-room-1',
      expect.objectContaining({
        callId: 'call-inbound-uuid',
        tenantId: '11111111-1111-4111-8111-111111111111',
        leaseId: 'lease-inbound-1',
        direction: 'inbound',
      }),
      3600,
    );
    expect(metricsMock.recordInboundCallResolved).toHaveBeenCalledWith(
      'rag',
      'accepted',
    );
  });

  it('rejects inbound call cleanly when shared concurrency pool is full', async () => {
    resolveInboundContextMock.mockResolvedValue(null);
    limiterMock.acquire.mockResolvedValue({
      acquired: false,
      currentCount: 4,
      limit: 4,
    });

    const useCase = new ResolveInboundCallUseCase(
      repoMock,
      stateMock,
      limiterMock,
      defaults,
      metricsMock,
      () => 'call-rejected-1',
    );

    const res = await useCase.execute({
      roomName: 'inbound-room-full',
      fromNumber: '+573112223344',
      toNumber: '+576015550100',
    });

    expect(res.accepted).toBe(false);
    expect(res.reason).toBe('CONCURRENCY_LIMIT_REACHED');
    expect(stateMock.setState).not.toHaveBeenCalled();
    expect(metricsMock.recordConcurrencyRejection).toHaveBeenCalledWith(
      'synerjoy-demo',
      'inbound',
    );
    expect(metricsMock.recordInboundCallResolved).toHaveBeenCalledWith(
      'intent',
      'rejected_concurrency',
    );
  });

  it('accepts unknown caller gracefully without contact metadata', async () => {
    resolveInboundContextMock.mockResolvedValue({
      tenant: {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'synerjoy-demo',
        name: 'Synerjoy BPO (Piloto)',
        maxConcurrency: 4,
        concurrencyMode: 'fixed_2_2',
        inboundPriority: true,
      },
    });
    limiterMock.acquire.mockResolvedValue({
      acquired: true,
      currentCount: 1,
      limit: 2,
      leaseId: 'lease-fixed-1',
    });

    const useCase = new ResolveInboundCallUseCase(
      repoMock,
      stateMock,
      limiterMock,
      defaults,
      metricsMock,
      () => 'call-unknown-1',
    );

    const res = await useCase.execute({
      roomName: 'inbound-room-unknown',
      fromNumber: '+573999999999',
    });

    expect(res.accepted).toBe(true);
    expect(res.callerIdentified).toBe(false);
    expect(res.contactMetadata).toBeUndefined();
    expect(res.concurrencyResource).toBe('pool:agent:intent');
    expect(res.concurrencyLimit).toBe(2);
    expect(metricsMock.recordInboundCallResolved).toHaveBeenCalledWith(
      'intent',
      'unknown_caller',
    );
  });
});
