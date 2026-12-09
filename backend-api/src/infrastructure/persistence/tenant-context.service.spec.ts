import { DrizzleDb, TenantContextService } from './tenant-context.service';

describe('TenantContextService', () => {
  const validTenantId = '11111111-1111-4111-8111-111111111111';

  it('sets transaction-local app.current_tenant_id before running the operation', async () => {
    const executeMock = jest.fn().mockResolvedValue(undefined);
    const fakeTx = { execute: executeMock };
    const transactionMock = jest
      .fn()
      .mockImplementation(async (cb: (tx: typeof fakeTx) => Promise<unknown>) =>
        cb(fakeTx),
      );

    const service = new TenantContextService({
      transaction: transactionMock,
    } as unknown as DrizzleDb);

    const result = await service.withTenant(validTenantId, async (tx) => {
      expect(tx).toBe(fakeTx);
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed tenantId values before opening a transaction', async () => {
    const transactionMock = jest.fn();
    const service = new TenantContextService({
      transaction: transactionMock,
    } as unknown as DrizzleDb);

    await expect(
      service.withTenant('not-a-uuid', async () => 'never'),
    ).rejects.toThrow('Invalid tenantId UUID');

    expect(transactionMock).not.toHaveBeenCalled();
  });
});
