import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns.schema';
import { knowledgeDocStatusEnum, knowledgeDocTypeEnum } from './enums';
import { tenants } from './tenants.schema';

export const EMBEDDING_DIMENSIONS = 768;

export const knowledgeDocuments = pgTable(
  'knowledge_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, {
      onDelete: 'set null',
    }),
    title: varchar('title', { length: 200 }).notNull(),
    docType: knowledgeDocTypeEnum('doc_type').notNull(),
    sourceFilename: varchar('source_filename', { length: 255 }).notNull(),
    markdownContent: text('markdown_content').notNull(),
    contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
    version: integer('version').notNull().default(1),
    status: knowledgeDocStatusEnum('status').notNull().default('pending'),
    effectiveFrom: timestamp('effective_from', { withTimezone: true })
      .defaultNow()
      .notNull(),
    effectiveUntil: timestamp('effective_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_knowledge_docs_tenant_type').on(table.tenantId, table.docType),
    index('idx_knowledge_docs_tenant_status').on(table.tenantId, table.status),
    uniqueIndex('uq_knowledge_docs_tenant_filename_ver').on(
      table.tenantId,
      table.sourceFilename,
      table.version,
    ),
  ],
);

export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    headingPath: varchar('heading_path', { length: 300 }),
    content: text('content').notNull(),
    tokenCount: integer('token_count').notNull().default(0),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_knowledge_chunks_tenant_doc').on(table.tenantId, table.documentId),
    index('idx_knowledge_chunks_embedding_hnsw').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops'),
    ),
  ],
);
