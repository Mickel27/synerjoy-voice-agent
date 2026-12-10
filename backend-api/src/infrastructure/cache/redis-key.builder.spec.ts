import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.schema';
import { RedisKeyBuilder } from './redis-key.builder';

describe('RedisKeyBuilder', () => {
  const configMock = {
    get: jest.fn().mockReturnValue('synerjoy'),
  } as unknown as ConfigService<EnvConfig, true>;

  const builder = new RedisKeyBuilder(configMock);

  it('builds a multi-tenant key with prefix, tenantId, namespace, and segments', () => {
    expect(
      builder.forTenant('tenant-1', 'concurrency', 'campaign:camp-9:calls'),
    ).toBe('synerjoy:tenant:tenant-1:concurrency:campaign:camp-9:calls');
  });

  it('throws if tenantId is empty', () => {
    expect(() => builder.forTenant('   ', 'cache', 'rag:1')).toThrow(
      'tenantId is required',
    );
  });

  it('throws if namespace is empty', () => {
    expect(() => builder.forTenant('tenant-1', '', 'rag:1')).toThrow(
      'namespace is required',
    );
  });
});
