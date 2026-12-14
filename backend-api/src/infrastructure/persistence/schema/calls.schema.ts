import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { agents } from './agents.schema';
import { campaigns, contacts } from './campaigns.schema';
import {
  agentTypeEnum,
  agreementStatusEnum,
  amdResultEnum,
  callDirectionEnum,
  callStatusEnum,
} from './enums';
import { tenants } from './tenants.schema';

export const cdrCalls = pgTable(
  'cdr_calls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, {
      onDelete: 'set null',
    }),
    contactId: uuid('contact_id').references(() => contacts.id, {
      onDelete: 'set null',
    }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'restrict' }),
    agentType: agentTypeEnum('agent_type').notNull(),
    direction: callDirectionEnum('direction').notNull(),
    status: callStatusEnum('status').notNull().default('initiated'),
    fromNumber: varchar('from_number', { length: 32 }).notNull(),
    toNumber: varchar('to_number', { length: 32 }).notNull(),
    livekitRoomName: varchar('livekit_room_name', { length: 160 }).notNull(),
    livekitSipCallId: varchar('livekit_sip_call_id', { length: 160 }),
    sipHangupCause: varchar('sip_hangup_cause', { length: 80 }),
    amdResult: amdResultEnum('amd_result').notNull().default('unknown'),
    dispositionCode: varchar('disposition_code', { length: 64 }),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    billableSeconds: integer('billable_seconds').notNull().default(0),
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 10, scale: 6 })
      .notNull()
      .default('0.000000'),
    recordingObjectKey: text('recording_object_key'),
    recordingSha256: varchar('recording_sha256', { length: 64 }),
    transcriptJson: jsonb('transcript_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    sipHeaders: jsonb('sip_headers')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_cdr_calls_livekit_room').on(table.livekitRoomName),
    index('idx_cdr_calls_tenant_started').on(table.tenantId, table.startedAt),
    index('idx_cdr_calls_tenant_direction').on(table.tenantId, table.direction),
    index('idx_cdr_calls_campaign_id').on(table.campaignId),
    index('idx_cdr_calls_contact_id').on(table.contactId),
  ],
);

export const negotiations = pgTable(
  'negotiations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    callId: uuid('call_id')
      .notNull()
      .references(() => cdrCalls.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contacts.id, {
      onDelete: 'set null',
    }),
    identityVerified: boolean('identity_verified').notNull().default(false),
    offersPresented: jsonb('offers_presented')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    objectionsDetected: jsonb('objections_detected')
      .$type<string[]>()
      .notNull()
      .default([]),
    ragChunkIds: jsonb('rag_chunk_ids').$type<string[]>().notNull().default([]),
    summary: text('summary'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_negotiations_tenant_call').on(table.tenantId, table.callId),
    index('idx_negotiations_contact_id').on(table.contactId),
  ],
);

export const agreements = pgTable(
  'agreements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    callId: uuid('call_id')
      .notNull()
      .references(() => cdrCalls.id, { onDelete: 'restrict' }),
    negotiationId: uuid('negotiation_id').references(() => negotiations.id, {
      onDelete: 'set null',
    }),
    contactId: uuid('contact_id').references(() => contacts.id, {
      onDelete: 'set null',
    }),
    status: agreementStatusEnum('status').notNull().default('accepted'),
    agreedAmountCop: numeric('agreed_amount_cop', {
      precision: 14,
      scale: 2,
    }).notNull(),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    installmentsCount: integer('installments_count').notNull().default(1),
    firstDueDate: timestamp('first_due_date', { withTimezone: true }).notNull(),
    paymentChannel: varchar('payment_channel', { length: 64 }),
    evidenceHash: varchar('evidence_hash', { length: 64 }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_agreements_tenant_status').on(table.tenantId, table.status),
    index('idx_agreements_call_id').on(table.callId),
    index('idx_agreements_contact_id').on(table.contactId),
  ],
);

export const tokenUsage = pgTable(
  'token_usage',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    callId: uuid('call_id').references(() => cdrCalls.id, {
      onDelete: 'set null',
    }),
    agentId: uuid('agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    provider: varchar('provider', { length: 64 }).notNull(),
    model: varchar('model', { length: 80 }).notNull(),
    operation: varchar('operation', { length: 32 }).notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    sttSeconds: numeric('stt_seconds', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    ttsCharacters: integer('tts_characters').notNull().default(0),
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 10, scale: 6 })
      .notNull()
      .default('0.000000'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_token_usage_tenant_created').on(table.tenantId, table.createdAt),
    index('idx_token_usage_call_id').on(table.callId),
  ],
);

