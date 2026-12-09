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
import { agentTypeEnum } from './enums';
import { tenants } from './tenants.schema';

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 140 }).notNull(),
    type: agentTypeEnum('type').notNull(),
    livekitAgentName: varchar('livekit_agent_name', { length: 120 }).notNull(),
    systemPrompt: text('system_prompt').notNull(),
    voiceId: varchar('voice_id', { length: 120 }),
    llmModel: varchar('llm_model', { length: 80 })
      .notNull()
      .default('gemini-2.5-flash'),
    sttModel: varchar('stt_model', { length: 80 })
      .notNull()
      .default('deepgram-nova-3'),
    ttsModel: varchar('tts_model', { length: 80 })
      .notNull()
      .default('cartesia-sonic-3'),
    guardrailsConfig: jsonb('guardrails_config')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_agents_tenant_id').on(table.tenantId),
    uniqueIndex('uq_agents_tenant_name').on(table.tenantId, table.name),
  ],
);

export const flows = pgTable(
  'flows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 160 }).notNull(),
    version: integer('version').notNull().default(1),
    definition: jsonb('definition')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    isPublished: boolean('is_published').notNull().default(false),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_flows_tenant_agent').on(table.tenantId, table.agentId),
    uniqueIndex('uq_flows_agent_version').on(table.agentId, table.version),
  ],
);
