import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { agents } from './agents.schema';
import { campaignStatusEnum, contactStatusEnum } from './enums';
import { tenants } from './tenants.schema';

export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 180 }).notNull(),
    portfolioName: varchar('portfolio_name', { length: 160 }),
    status: campaignStatusEnum('status').notNull().default('draft'),
    maxAttemptsPerContact: integer('max_attempts_per_contact').notNull().default(3),
    maxCallsPerSecond: integer('max_calls_per_second').notNull().default(1),
    enforceLaw2300: boolean('enforce_law_2300').notNull().default(true),
    scheduledStartAt: timestamp('scheduled_start_at', { withTimezone: true }),
    scheduledEndAt: timestamp('scheduled_end_at', { withTimezone: true }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_campaigns_tenant_status').on(table.tenantId, table.status),
    index('idx_campaigns_agent_id').on(table.agentId),
  ],
);

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    externalRef: varchar('external_ref', { length: 120 }).notNull(),
    firstName: varchar('first_name', { length: 120 }).notNull(),
    documentLast4: varchar('document_last4', { length: 4 }).notNull(),
    phoneE164: varchar('phone_e164', { length: 20 }).notNull(),
    totalDebtCop: numeric('total_debt_cop', { precision: 14, scale: 2 }).notNull(),
    daysOverdue: integer('days_overdue').notNull().default(0),
    maxDiscountPct: numeric('max_discount_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    status: contactStatusEnum('status').notNull().default('pending'),
    attemptsCount: integer('attempts_count').notNull().default(0),
    isDnc: boolean('is_dnc').notNull().default(false),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastEffectiveContactAt: timestamp('last_effective_contact_at', {
      withTimezone: true,
    }),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    extraPayload: jsonb('extra_payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_contacts_campaign_external_ref').on(
      table.campaignId,
      table.externalRef,
    ),
    index('idx_contacts_tenant_phone').on(table.tenantId, table.phoneE164),
    index('idx_contacts_campaign_status').on(table.campaignId, table.status),
    index('idx_contacts_next_retry').on(table.tenantId, table.nextRetryAt),
  ],
);
