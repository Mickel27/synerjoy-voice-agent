import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { concurrencyModeEnum } from './enums';

export const saasPlans = pgTable(
  'saas_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    maxConcurrency: integer('max_concurrency').notNull().default(4),
    monthlyMinutesLimit: integer('monthly_minutes_limit').notNull().default(10000),
    monthlyTokenBudget: integer('monthly_token_budget').notNull().default(10000000),
    intentAgentEnabled: boolean('intent_agent_enabled').notNull().default(true),
    ragAgentEnabled: boolean('rag_agent_enabled').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_saas_plans_code').on(table.code)],
);

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => saasPlans.id, { onDelete: 'restrict' }),
    slug: varchar('slug', { length: 80 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    taxId: varchar('tax_id', { length: 32 }),
    maxConcurrency: integer('max_concurrency').notNull().default(4),
    concurrencyMode: concurrencyModeEnum('concurrency_mode')
      .notNull()
      .default('dynamic'),
    inboundPriority: boolean('inbound_priority').notNull().default(true),
    timezone: varchar('timezone', { length: 64 })
      .notNull()
      .default('America/Bogota'),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_tenants_slug').on(table.slug),
    index('idx_tenants_plan_id').on(table.planId),
  ],
);
