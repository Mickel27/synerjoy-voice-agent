CREATE TYPE "public"."agent_type" AS ENUM('intent', 'generative_rag');--> statement-breakpoint
CREATE TYPE "public"."agreement_status" AS ENUM('proposed', 'accepted', 'rejected', 'fulfilled', 'defaulted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."amd_result" AS ENUM('unknown', 'human', 'machine', 'fax');--> statement-breakpoint
CREATE TYPE "public"."audit_actor_type" AS ENUM('user', 'voicebot', 'dialer', 'system', 'webhook');--> statement-breakpoint
CREATE TYPE "public"."call_direction" AS ENUM('outbound', 'inbound');--> statement-breakpoint
CREATE TYPE "public"."call_status" AS ENUM('initiated', 'ringing', 'answered', 'completed', 'busy', 'no_answer', 'voicemail', 'failed', 'transferred');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'scheduled', 'active', 'paused', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."concurrency_mode" AS ENUM('fixed_2_2', 'dynamic');--> statement-breakpoint
CREATE TYPE "public"."contact_status" AS ENUM('pending', 'dialing', 'contacted', 'agreement_reached', 'no_answer', 'voicemail', 'dnc_blocked', 'law2300_blocked', 'paid', 'failed');--> statement-breakpoint
CREATE TYPE "public"."knowledge_doc_status" AS ENUM('pending', 'indexing', 'indexed', 'failed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."knowledge_doc_type" AS ENUM('guion', 'objecion', 'negociacion', 'politica', 'procedimiento');--> statement-breakpoint
CREATE TABLE "saas_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"max_concurrency" integer DEFAULT 4 NOT NULL,
	"monthly_minutes_limit" integer DEFAULT 10000 NOT NULL,
	"monthly_token_budget" integer DEFAULT 10000000 NOT NULL,
	"intent_agent_enabled" boolean DEFAULT true NOT NULL,
	"rag_agent_enabled" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(160) NOT NULL,
	"tax_id" varchar(32),
	"max_concurrency" integer DEFAULT 4 NOT NULL,
	"concurrency_mode" "concurrency_mode" DEFAULT 'dynamic' NOT NULL,
	"inbound_priority" boolean DEFAULT true NOT NULL,
	"timezone" varchar(64) DEFAULT 'America/Bogota' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(140) NOT NULL,
	"type" "agent_type" NOT NULL,
	"livekit_agent_name" varchar(120) NOT NULL,
	"system_prompt" text NOT NULL,
	"voice_id" varchar(120),
	"llm_model" varchar(80) DEFAULT 'gemini-2.5-flash' NOT NULL,
	"stt_model" varchar(80) DEFAULT 'deepgram-nova-3' NOT NULL,
	"tts_model" varchar(80) DEFAULT 'cartesia-sonic-3' NOT NULL,
	"guardrails_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" varchar(160) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"definition" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" varchar(180) NOT NULL,
	"portfolio_name" varchar(160),
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"max_attempts_per_contact" integer DEFAULT 3 NOT NULL,
	"max_calls_per_second" integer DEFAULT 1 NOT NULL,
	"enforce_law_2300" boolean DEFAULT true NOT NULL,
	"scheduled_start_at" timestamp with time zone,
	"scheduled_end_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"external_ref" varchar(120) NOT NULL,
	"first_name" varchar(120) NOT NULL,
	"document_last4" varchar(4) NOT NULL,
	"phone_e164" varchar(20) NOT NULL,
	"total_debt_cop" numeric(14, 2) NOT NULL,
	"days_overdue" integer DEFAULT 0 NOT NULL,
	"max_discount_pct" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"status" "contact_status" DEFAULT 'pending' NOT NULL,
	"attempts_count" integer DEFAULT 0 NOT NULL,
	"is_dnc" boolean DEFAULT false NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_effective_contact_at" timestamp with time zone,
	"next_retry_at" timestamp with time zone,
	"extra_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"negotiation_id" uuid,
	"contact_id" uuid,
	"status" "agreement_status" DEFAULT 'accepted' NOT NULL,
	"agreed_amount_cop" numeric(14, 2) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"installments_count" integer DEFAULT 1 NOT NULL,
	"first_due_date" timestamp with time zone NOT NULL,
	"payment_channel" varchar(64),
	"evidence_hash" varchar(64),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cdr_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid,
	"contact_id" uuid,
	"agent_id" uuid NOT NULL,
	"agent_type" "agent_type" NOT NULL,
	"direction" "call_direction" NOT NULL,
	"status" "call_status" DEFAULT 'initiated' NOT NULL,
	"from_number" varchar(32) NOT NULL,
	"to_number" varchar(32) NOT NULL,
	"livekit_room_name" varchar(160) NOT NULL,
	"livekit_sip_call_id" varchar(160),
	"sip_hangup_cause" varchar(80),
	"amd_result" "amd_result" DEFAULT 'unknown' NOT NULL,
	"disposition_code" varchar(64),
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"billable_seconds" integer DEFAULT 0 NOT NULL,
	"estimated_cost_usd" numeric(10, 6) DEFAULT '0.000000' NOT NULL,
	"recording_object_key" text,
	"recording_sha256" varchar(64),
	"transcript_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sip_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "negotiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"contact_id" uuid,
	"identity_verified" boolean DEFAULT false NOT NULL,
	"offers_presented" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"objections_detected" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rag_chunk_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "token_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"call_id" uuid,
	"agent_id" uuid,
	"provider" varchar(64) NOT NULL,
	"model" varchar(80) NOT NULL,
	"operation" varchar(32) NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"stt_seconds" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"tts_characters" integer DEFAULT 0 NOT NULL,
	"estimated_cost_usd" numeric(10, 6) DEFAULT '0.000000' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"heading_path" varchar(300),
	"content" text NOT NULL,
	"token_count" integer DEFAULT 0 NOT NULL,
	"embedding" vector(768) NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid,
	"title" varchar(200) NOT NULL,
	"doc_type" "knowledge_doc_type" NOT NULL,
	"source_filename" varchar(255) NOT NULL,
	"markdown_content" text NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" "knowledge_doc_status" DEFAULT 'pending' NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"actor_type" "audit_actor_type" NOT NULL,
	"actor_id" varchar(120) NOT NULL,
	"action" varchar(120) NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" uuid,
	"correlation_id" varchar(120),
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" varchar(64),
	"entry_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_id_saas_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."saas_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flows" ADD CONSTRAINT "flows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flows" ADD CONSTRAINT "flows_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_call_id_cdr_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."cdr_calls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_negotiation_id_negotiations_id_fk" FOREIGN KEY ("negotiation_id") REFERENCES "public"."negotiations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cdr_calls" ADD CONSTRAINT "cdr_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cdr_calls" ADD CONSTRAINT "cdr_calls_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cdr_calls" ADD CONSTRAINT "cdr_calls_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cdr_calls" ADD CONSTRAINT "cdr_calls_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negotiations" ADD CONSTRAINT "negotiations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negotiations" ADD CONSTRAINT "negotiations_call_id_cdr_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."cdr_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negotiations" ADD CONSTRAINT "negotiations_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_usage" ADD CONSTRAINT "token_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_usage" ADD CONSTRAINT "token_usage_call_id_cdr_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."cdr_calls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_usage" ADD CONSTRAINT "token_usage_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_saas_plans_code" ON "saas_plans" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenants_slug" ON "tenants" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "idx_tenants_plan_id" ON "tenants" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "idx_agents_tenant_id" ON "agents" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agents_tenant_name" ON "agents" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "idx_flows_tenant_agent" ON "flows" USING btree ("tenant_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_flows_agent_version" ON "flows" USING btree ("agent_id","version");--> statement-breakpoint
CREATE INDEX "idx_campaigns_tenant_status" ON "campaigns" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "idx_campaigns_agent_id" ON "campaigns" USING btree ("agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contacts_campaign_external_ref" ON "contacts" USING btree ("campaign_id","external_ref");--> statement-breakpoint
CREATE INDEX "idx_contacts_tenant_phone" ON "contacts" USING btree ("tenant_id","phone_e164");--> statement-breakpoint
CREATE INDEX "idx_contacts_campaign_status" ON "contacts" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "idx_contacts_next_retry" ON "contacts" USING btree ("tenant_id","next_retry_at");--> statement-breakpoint
CREATE INDEX "idx_agreements_tenant_status" ON "agreements" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "idx_agreements_call_id" ON "agreements" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "idx_agreements_contact_id" ON "agreements" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cdr_calls_livekit_room" ON "cdr_calls" USING btree ("livekit_room_name");--> statement-breakpoint
CREATE INDEX "idx_cdr_calls_tenant_started" ON "cdr_calls" USING btree ("tenant_id","started_at");--> statement-breakpoint
CREATE INDEX "idx_cdr_calls_tenant_direction" ON "cdr_calls" USING btree ("tenant_id","direction");--> statement-breakpoint
CREATE INDEX "idx_cdr_calls_campaign_id" ON "cdr_calls" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "idx_cdr_calls_contact_id" ON "cdr_calls" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "idx_negotiations_tenant_call" ON "negotiations" USING btree ("tenant_id","call_id");--> statement-breakpoint
CREATE INDEX "idx_negotiations_contact_id" ON "negotiations" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "idx_token_usage_tenant_created" ON "token_usage" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_token_usage_call_id" ON "token_usage" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "idx_knowledge_chunks_tenant_doc" ON "knowledge_chunks" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE INDEX "idx_knowledge_chunks_embedding_hnsw" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_knowledge_docs_tenant_type" ON "knowledge_documents" USING btree ("tenant_id","doc_type");--> statement-breakpoint
CREATE INDEX "idx_knowledge_docs_tenant_status" ON "knowledge_documents" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_knowledge_docs_tenant_filename_ver" ON "knowledge_documents" USING btree ("tenant_id","source_filename","version");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_tenant_created" ON "audit_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_entity" ON "audit_logs" USING btree ("tenant_id","entity_type","entity_id");