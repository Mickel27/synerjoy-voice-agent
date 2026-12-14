import {
  index,
  jsonb,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { auditActorTypeEnum } from './enums';
import { tenants } from './tenants.schema';

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    actorType: auditActorTypeEnum('actor_type').notNull(),
    actorId: varchar('actor_id', { length: 120 }).notNull(),
    action: varchar('action', { length: 120 }).notNull(),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: uuid('entity_id'),
    correlationId: varchar('correlation_id', { length: 120 }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    prevHash: varchar('prev_hash', { length: 64 }),
    entryHash: varchar('entry_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_tenant_created').on(table.tenantId, table.createdAt),
    index('idx_audit_logs_entity').on(table.tenantId, table.entityType, table.entityId),
  ],
);
