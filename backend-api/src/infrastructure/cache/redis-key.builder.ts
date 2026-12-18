import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.schema';

/**
 * Construye claves Redis con prefijo de entorno y aislamiento obligatorio por tenant.
 * Formato: {prefix}:tenant:{tenantId}:{namespace}:{segments...}
 */
@Injectable()
export class RedisKeyBuilder {
  private readonly prefix: string;

  constructor(config: ConfigService<EnvConfig, true>) {
    this.prefix = config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  forTenant(tenantId: string, namespace: string, ...segments: string[]): string {
    const cleanTenant = tenantId.trim();
    if (!cleanTenant) {
      throw new Error('tenantId is required to build a multi-tenant Redis key');
    }
    const cleanNamespace = namespace.trim();
    if (!cleanNamespace) {
      throw new Error('namespace is required to build a Redis key');
    }
    const cleanSegments = segments
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);

    return [
      this.prefix,
      'tenant',
      cleanTenant,
      cleanNamespace,
      ...cleanSegments,
    ].join(':');
  }

  forGlobal(namespace: string, ...segments: string[]): string {
    const cleanNamespace = namespace.trim();
    if (!cleanNamespace) {
      throw new Error('namespace is required to build a Redis key');
    }
    const cleanSegments = segments
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);

    return [this.prefix, 'global', cleanNamespace, ...cleanSegments].join(':');
  }
}
