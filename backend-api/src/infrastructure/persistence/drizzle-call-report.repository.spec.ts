import { DrizzleCallReportRepository } from './drizzle-call-report.repository';
import { DrizzleDb, TenantContextService } from './tenant-context.service';

describe('DrizzleCallReportRepository', () => {
  const tenantContextMock = {
    withTenant: jest.fn(),
  } as unknown as TenantContextService;

  const dbMock = {
    select: jest.fn(),
  } as unknown as DrizzleDb;

  const repository = new DrizzleCallReportRepository(tenantContextMock, dbMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns null authorization context for non-UUID tenantId without querying DB', async () => {
    const res = await repository.getDialerAuthorizationContext(
      'tenant-smoke-001',
      'camp-1',
      'cnt-1',
    );
    expect(res).toBeNull();
    expect(tenantContextMock.withTenant).not.toHaveBeenCalled();
  });

  it('skips DB persistence safely for non-UUID tenantId', async () => {
    const res = await repository.persistCallReport({
      callId: 'call-smoke-1',
      tenantId: 'tenant-smoke-001',
      agentType: 'intent',
      direction: 'outbound',
      status: 'completed',
      fromNumber: 'synerjoy-sip',
      toNumber: '+573001234567',
      livekitRoomName: 'mock-room-1',
      amdResult: 'human',
      durationSeconds: 30,
      transcript: [],
    });

    expect(res).toEqual({ persisted: false, tokenUsageCount: 0 });
    expect(tenantContextMock.withTenant).not.toHaveBeenCalled();
  });
});
