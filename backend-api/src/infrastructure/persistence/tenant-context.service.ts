import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE_DB } from './database.tokens';
import * as schema from './schema';

export type DrizzleDb = NodePgDatabase<typeof schema>;

export type DrizzleTransaction = Parameters<
  Parameters<DrizzleDb['transaction']>[0]
>[0];

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executes database operations within a PostgreSQL transaction scoped to a
 * single tenant via transaction-local `app.current_tenant_id` (RLS).
 */
@Injectable()
export class TenantContextService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDb) {}

  async withTenant<T>(
    tenantId: string,
    operation: (tx: DrizzleTransaction) => Promise<T>,
  ): Promise<T> {
    if (!UUID_REGEX.test(tenantId)) {
      throw new Error(`Invalid tenantId UUID: "${tenantId}"`);
    }

    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`,
      );
      return operation(tx);
    });
  }
}
