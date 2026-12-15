import { bogotaLocalToUtcDate } from '../../domain/compliance/law2300.policy';
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
import { AuthorizeDialerCallUseCase } from './authorize-dialer-call.use-case';

describe('AuthorizeDialerCallUseCase', () => {
  const defaults = {
    maxConcurrency: 4,
    concurrencyMode: 'dynamic' as const,
    inboundPriority: true,
    enforceLaw2300: true,
    maxCallsPerSecond: 1,
    maxAttemptsPerContact: 3,
  };

  const repoMock: jest.Mocked<CallReportRepositoryPort> = {
    getDialerAuthorizationContext: jest.fn(),
    persistCallReport: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('authorizes a valid contact inside Ley 2300 window and returns tenant policy + debtor metadata', async () => {
    repoMock.getDialerAuthorizationContext.mockResolvedValue({
      tenantPolicy: {
        maxConcurrency: 4,
        concurrencyMode: 'fixed_2_2',
        inboundPriority: true,
      },
      campaignPolicy: {
        enforceLaw2300: true,
        maxAttemptsPerContact: 3,
        maxCallsPerSecond: 2,
      },
      contact: {
        id: 'cnt-1',
        isDnc: false,
        attemptsCount: 1,
        lastEffectiveContactAt: null,
        metadata: { nombre_deudor: 'Carlos', saldo_total_cop: '1850000' },
      },
    });

    const useCase = new AuthorizeDialerCallUseCase(
      repoMock,
      defaults,
      () => bogotaLocalToUtcDate(2026, 12, 15, 11, 0),
    );

    const result = await useCase.execute({
      callId: 'c1',
      tenantId: 't1',
      campaignId: 'camp1',
      contactId: 'cnt-1',
      destinationE164: '+573001234567',
      agentType: 'intent',
    });

    expect(result.allowed).toBe(true);
    expect(result.policy.concurrencyMode).toBe('fixed_2_2');
    expect(result.policy.maxCallsPerSecond).toBe(2);
    expect(result.contactMetadata).toEqual({
      nombre_deudor: 'Carlos',
      saldo_total_cop: '1850000',
    });
  });

  it('rejects DNC contacts permanently', async () => {
    repoMock.getDialerAuthorizationContext.mockResolvedValue({
      tenantPolicy: {
        maxConcurrency: 4,
        concurrencyMode: 'dynamic',
        inboundPriority: true,
      },
      contact: {
        id: 'cnt-1',
        isDnc: true,
        attemptsCount: 0,
        lastEffectiveContactAt: null,
        metadata: {},
      },
    });

    const useCase = new AuthorizeDialerCallUseCase(
      repoMock,
      defaults,
      () => bogotaLocalToUtcDate(2026, 12, 15, 11, 0),
    );

    const result = await useCase.execute({
      callId: 'c1',
      tenantId: 't1',
      campaignId: 'camp1',
      contactId: 'cnt-1',
      destinationE164: '+573001234567',
      agentType: 'intent',
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('dnc_blocked');
    expect(result.retryable).toBe(false);
  });

  it('defers calls outside Ley 2300 window even when DB context is null (smoke/default mode)', async () => {
    repoMock.getDialerAuthorizationContext.mockResolvedValue(null);

    const useCase = new AuthorizeDialerCallUseCase(
      repoMock,
      defaults,
      () => bogotaLocalToUtcDate(2026, 12, 20, 14, 0), // Sunday
    );

    const result = await useCase.execute({
      callId: 'c1',
      tenantId: 'tenant-smoke',
      campaignId: 'camp-smoke',
      contactId: 'cnt-smoke',
      destinationE164: '+573001234567',
      agentType: 'intent',
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('outside_legal_window');
    expect(result.retryable).toBe(true);
    expect(result.nextAllowedAt).toBeDefined();
  });
});
