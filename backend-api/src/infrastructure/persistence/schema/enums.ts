import { pgEnum } from 'drizzle-orm/pg-core';

export const concurrencyModeEnum = pgEnum('concurrency_mode', [
  'fixed_2_2',
  'dynamic',
]);

export const agentTypeEnum = pgEnum('agent_type', [
  'intent',
  'generative_rag',
]);

export const campaignStatusEnum = pgEnum('campaign_status', [
  'draft',
  'scheduled',
  'active',
  'paused',
  'completed',
  'cancelled',
]);

export const contactStatusEnum = pgEnum('contact_status', [
  'pending',
  'dialing',
  'contacted',
  'agreement_reached',
  'no_answer',
  'voicemail',
  'dnc_blocked',
  'law2300_blocked',
  'paid',
  'failed',
]);

export const callDirectionEnum = pgEnum('call_direction', [
  'outbound',
  'inbound',
]);

export const callStatusEnum = pgEnum('call_status', [
  'initiated',
  'ringing',
  'answered',
  'completed',
  'busy',
  'no_answer',
  'voicemail',
  'failed',
  'transferred',
]);

export const amdResultEnum = pgEnum('amd_result', [
  'unknown',
  'human',
  'machine',
  'fax',
]);

export const agreementStatusEnum = pgEnum('agreement_status', [
  'proposed',
  'accepted',
  'rejected',
  'fulfilled',
  'defaulted',
  'cancelled',
]);

export const knowledgeDocTypeEnum = pgEnum('knowledge_doc_type', [
  'guion',
  'objecion',
  'negociacion',
  'politica',
  'procedimiento',
]);

export const knowledgeDocStatusEnum = pgEnum('knowledge_doc_status', [
  'pending',
  'indexing',
  'indexed',
  'failed',
  'archived',
]);

export const auditActorTypeEnum = pgEnum('audit_actor_type', [
  'user',
  'voicebot',
  'dialer',
  'system',
  'webhook',
]);
