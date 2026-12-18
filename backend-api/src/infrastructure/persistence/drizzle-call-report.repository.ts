import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  CallReportRepositoryPort,
  DialerAuthorizationContext,
  InboundCallContextData,
  PersistCallReportInput,
  PersistCallReportResult,
  PersistedCallTrace,
  ResolveInboundContextQuery,
} from '../../domain/ports/call-report.repository.port';
import {
  matchTenantDidRule,
  normalizeAgentTypeHint,
} from '../../domain/telephony/inbound-routing.policy';
import { DRIZZLE_DB } from './database.tokens';
import * as schema from './schema';
import { DrizzleDb, TenantContextService } from './tenant-context.service';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value?: string | null): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function mapAgentTypeToDb(
  agentType: 'intent' | 'rag',
): 'intent' | 'generative_rag' {
  return agentType === 'rag' ? 'generative_rag' : 'intent';
}

function mapDbAgentTypeToDomain(
  dbType: 'intent' | 'generative_rag',
): 'intent' | 'rag' {
  return dbType === 'generative_rag' ? 'rag' : 'intent';
}

function buildContactMetadata(
  contact: typeof schema.contacts.$inferSelect,
): Record<string, string> {
  const totalDebt = Number(contact.totalDebtCop);
  const maxDiscountPct = Number(contact.maxDiscountPct);
  const pisoMinimo = Math.round(totalDebt * (1 - maxDiscountPct / 100));
  const extra = contact.extraPayload ?? {};

  return {
    id_obligacion: contact.externalRef,
    nombre_deudor: contact.firstName,
    cedula_ultimos_4: contact.documentLast4,
    saldo_total_cop: String(Math.round(totalDebt)),
    piso_minimo_quita_cop: String(pisoMinimo),
    dias_mora: String(contact.daysOverdue),
    ...(typeof extra.entidad_mandante === 'string'
      ? { entidad_mandante: extra.entidad_mandante }
      : {}),
    ...(typeof extra.producto === 'string'
      ? { producto: extra.producto }
      : {}),
    ...(typeof extra.max_cuotas === 'number' ||
    typeof extra.max_cuotas === 'string'
      ? { max_cuotas: String(extra.max_cuotas) }
      : {}),
  };
}

function deriveContactStatus(
  input: PersistCallReportInput,
):
  | 'contacted'
  | 'agreement_reached'
  | 'no_answer'
  | 'voicemail'
  | 'failed' {
  if (input.paymentAgreement || input.dispositionCode === 'PROMESA_PAGO') {
    return 'agreement_reached';
  }
  if (input.amdResult === 'machine' || input.status === 'voicemail') {
    return 'voicemail';
  }
  if (input.status === 'no_answer' || input.status === 'busy') {
    return 'no_answer';
  }
  if (input.status === 'failed') {
    return 'failed';
  }
  return 'contacted';
}

@Injectable()
export class DrizzleCallReportRepository implements CallReportRepositoryPort {
  private readonly logger = new Logger(DrizzleCallReportRepository.name);

  constructor(
    private readonly tenantContext: TenantContextService,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDb,
  ) {}

  async getDialerAuthorizationContext(
    tenantId: string,
    campaignId: string,
    contactId: string,
  ): Promise<DialerAuthorizationContext | null> {
    if (!isUuid(tenantId)) {
      return null;
    }

    return this.tenantContext.withTenant(tenantId, async (tx) => {
      const [tenant] = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);

      if (!tenant) {
        return null;
      }

      let campaignPolicy: DialerAuthorizationContext['campaignPolicy'];
      if (isUuid(campaignId)) {
        const [campaign] = await tx
          .select()
          .from(schema.campaigns)
          .where(
            and(
              eq(schema.campaigns.id, campaignId),
              eq(schema.campaigns.tenantId, tenantId),
            ),
          )
          .limit(1);

        if (campaign) {
          campaignPolicy = {
            enforceLaw2300: campaign.enforceLaw2300,
            maxAttemptsPerContact: campaign.maxAttemptsPerContact,
            maxCallsPerSecond: campaign.maxCallsPerSecond,
          };
        }
      }

      let contactInfo: DialerAuthorizationContext['contact'];
      if (isUuid(contactId)) {
        const [contact] = await tx
          .select()
          .from(schema.contacts)
          .where(
            and(
              eq(schema.contacts.id, contactId),
              eq(schema.contacts.tenantId, tenantId),
            ),
          )
          .limit(1);

        if (contact) {
          contactInfo = {
            id: contact.id,
            isDnc: contact.isDnc,
            attemptsCount: contact.attemptsCount,
            lastEffectiveContactAt: contact.lastEffectiveContactAt ?? null,
            metadata: buildContactMetadata(contact),
          };
        }
      }

      return {
        tenantPolicy: {
          maxConcurrency: tenant.maxConcurrency,
          concurrencyMode: tenant.concurrencyMode,
          inboundPriority: tenant.inboundPriority,
        },
        campaignPolicy,
        contact: contactInfo,
      };
    });
  }

  async resolveInboundCallContext(
    query: ResolveInboundContextQuery,
  ): Promise<InboundCallContextData | null> {
    // 1. Resolver tenant desde tabla global `tenants` (sin RLS) por UUID, slug, DID o fallback activo
    let tenant: typeof schema.tenants.$inferSelect | undefined;
    let matchedDidRule: InboundCallContextData['tenant']['didRule'];

    if (isUuid(query.tenantId)) {
      const [found] = await this.db
        .select()
        .from(schema.tenants)
        .where(
          and(
            eq(schema.tenants.id, query.tenantId),
            eq(schema.tenants.isActive, true),
          ),
        )
        .limit(1);
      tenant = found;
    }

    if (!tenant && query.tenantSlug) {
      const [found] = await this.db
        .select()
        .from(schema.tenants)
        .where(
          and(
            eq(schema.tenants.slug, query.tenantSlug),
            eq(schema.tenants.isActive, true),
          ),
        )
        .limit(1);
      tenant = found;
    }

    if (!tenant && query.toNumberE164) {
      const activeTenants = await this.db
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.isActive, true));

      for (const candidate of activeTenants) {
        const match = matchTenantDidRule(
          candidate.settings,
          query.toNumberE164,
        );
        if (match.matched) {
          tenant = candidate;
          matchedDidRule = match.rule;
          break;
        }
      }
    }

    if (!tenant && query.defaultTenantSlug) {
      const [found] = await this.db
        .select()
        .from(schema.tenants)
        .where(
          and(
            eq(schema.tenants.slug, query.defaultTenantSlug),
            eq(schema.tenants.isActive, true),
          ),
        )
        .limit(1);
      tenant = found;
    }

    if (!tenant) {
      const [firstActive] = await this.db
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.isActive, true))
        .limit(1);
      tenant = firstActive;
    }

    if (!tenant) {
      return null;
    }

    if (!matchedDidRule && query.toNumberE164) {
      const match = matchTenantDidRule(tenant.settings, query.toNumberE164);
      if (match.matched) {
        matchedDidRule = match.rule;
      }
    }

    const defaultAgentType = normalizeAgentTypeHint(
      typeof tenant.settings?.defaultAgentType === 'string'
        ? tenant.settings.defaultAgentType
        : undefined,
    );

    const targetAgentType =
      query.preferredAgentType ??
      matchedDidRule?.agentType ??
      defaultAgentType ??
      'intent';

    // 2. Consultar contacto, campaña y agente estrictamente bajo RLS del tenant resuelto
    return this.tenantContext.withTenant(tenant.id, async (tx) => {
      const validHeaderCampaignId = isUuid(query.campaignId)
        ? query.campaignId
        : isUuid(matchedDidRule?.campaignId)
          ? matchedDidRule?.campaignId
          : undefined;

      let contact: typeof schema.contacts.$inferSelect | undefined;

      // 2a. Búsqueda prioritaria por obligación (ej. cabecera X-Synerjoy-Obligation desde IVR/PBX)
      if (query.obligationRef) {
        const conditions = [
          eq(schema.contacts.tenantId, tenant.id),
          eq(schema.contacts.externalRef, query.obligationRef),
        ];
        if (validHeaderCampaignId) {
          conditions.push(eq(schema.contacts.campaignId, validHeaderCampaignId));
        }
        const [found] = await tx
          .select()
          .from(schema.contacts)
          .where(and(...conditions))
          .orderBy(desc(schema.contacts.updatedAt))
          .limit(1);
        contact = found;
      }

      // 2b. Búsqueda por teléfono llamante (usa índice compuesto idx_contacts_tenant_phone)
      if (!contact && query.fromNumberE164) {
        const conditions = [
          eq(schema.contacts.tenantId, tenant.id),
          eq(schema.contacts.phoneE164, query.fromNumberE164),
        ];
        if (validHeaderCampaignId) {
          conditions.push(eq(schema.contacts.campaignId, validHeaderCampaignId));
        }
        const [found] = await tx
          .select()
          .from(schema.contacts)
          .where(and(...conditions))
          .orderBy(desc(schema.contacts.updatedAt))
          .limit(1);
        contact = found;
      }

      // 2c. Búsqueda por últimos 4 dígitos del documento capturados en IVR (si no coincidió por teléfono)
      if (!contact && query.documentLast4) {
        const conditions = [
          eq(schema.contacts.tenantId, tenant.id),
          eq(schema.contacts.documentLast4, query.documentLast4),
        ];
        if (validHeaderCampaignId) {
          conditions.push(eq(schema.contacts.campaignId, validHeaderCampaignId));
        }
        const [found] = await tx
          .select()
          .from(schema.contacts)
          .where(and(...conditions))
          .orderBy(desc(schema.contacts.updatedAt))
          .limit(1);
        contact = found;
      }

      const resolvedCampaignId = validHeaderCampaignId ?? contact?.campaignId;

      // 2d. Resolver agente configurado para el tenant
      const dbAgentType = mapAgentTypeToDb(targetAgentType);
      const [matchedAgent] = await tx
        .select()
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.tenantId, tenant.id),
            eq(schema.agents.type, dbAgentType),
          ),
        )
        .limit(1);

      const fallbackAgent =
        matchedAgent ??
        (
          await tx
            .select()
            .from(schema.agents)
            .where(eq(schema.agents.tenantId, tenant.id))
            .limit(1)
        )[0];

      return {
        tenant: {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          maxConcurrency: tenant.maxConcurrency,
          concurrencyMode: tenant.concurrencyMode,
          inboundPriority: tenant.inboundPriority,
          defaultAgentType,
          didRule: matchedDidRule,
        },
        agent: fallbackAgent
          ? {
              id: fallbackAgent.id,
              type: mapDbAgentTypeToDomain(fallbackAgent.type),
              livekitAgentName: fallbackAgent.livekitAgentName,
            }
          : undefined,
        campaignId: resolvedCampaignId,
        contact: contact
          ? {
              id: contact.id,
              campaignId: contact.campaignId,
              isDnc: contact.isDnc,
              metadata: buildContactMetadata(contact),
            }
          : undefined,
      };
    });
  }

  async persistCallReport(
    input: PersistCallReportInput,
  ): Promise<PersistCallReportResult> {
    if (!isUuid(input.tenantId)) {
      this.logger.debug(
        `Skipping PostgreSQL persistence for non-UUID tenantId=${input.tenantId} (smoke/mock mode)`,
      );
      return { persisted: false, tokenUsageCount: 0 };
    }

    return this.tenantContext.withTenant(input.tenantId, async (tx) => {
      const dbAgentType = mapAgentTypeToDb(input.agentType);

      let resolvedAgentId: string | undefined = isUuid(input.agentId)
        ? input.agentId
        : undefined;

      if (!resolvedAgentId) {
        const [agent] = await tx
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.tenantId, input.tenantId),
              eq(schema.agents.type, dbAgentType),
            ),
          )
          .limit(1);
        resolvedAgentId = agent?.id;
      }

      if (!resolvedAgentId) {
        this.logger.warn(
          `No agent found for tenant=${input.tenantId} type=${dbAgentType}; skipping CDR persistence`,
        );
        return { persisted: false, tokenUsageCount: 0 };
      }

      const validCampaignId = isUuid(input.campaignId)
        ? input.campaignId
        : null;
      const validContactId = isUuid(input.contactId) ? input.contactId : null;
      const validCallUuid = isUuid(input.callId) ? input.callId : undefined;

      const totalUsageCost = (input.tokenUsage ?? []).reduce(
        (acc, item) => acc + (item.estimatedCostUsd ?? 0),
        0,
      );
      const estimatedCostUsd = (
        input.estimatedCostUsd ?? totalUsageCost
      ).toFixed(6);

      // 1. Upsert CDR record (idempotent by livekitRoomName)
      const [cdr] = await tx
        .insert(schema.cdrCalls)
        .values({
          ...(validCallUuid ? { id: validCallUuid } : {}),
          tenantId: input.tenantId,
          campaignId: validCampaignId,
          contactId: validContactId,
          agentId: resolvedAgentId,
          agentType: dbAgentType,
          direction: input.direction,
          status: input.status,
          fromNumber: input.fromNumber,
          toNumber: input.toNumber,
          livekitRoomName: input.livekitRoomName,
          livekitSipCallId: input.livekitSipCallId ?? null,
          sipHangupCause: input.sipHangupCause ?? null,
          amdResult: input.amdResult,
          dispositionCode: input.dispositionCode ?? null,
          durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
          billableSeconds: Math.max(
            0,
            Math.round(input.billableSeconds ?? input.durationSeconds),
          ),
          estimatedCostUsd,
          transcriptJson: input.transcript,
          sipHeaders: input.sipHeaders ?? {},
          startedAt: input.startedAt ?? new Date(),
          answeredAt: input.answeredAt ?? null,
          endedAt: input.endedAt ?? new Date(),
        })
        .onConflictDoUpdate({
          target: schema.cdrCalls.livekitRoomName,
          set: {
            status: input.status,
            sipHangupCause: input.sipHangupCause ?? null,
            amdResult: input.amdResult,
            dispositionCode: input.dispositionCode ?? null,
            durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
            billableSeconds: Math.max(
              0,
              Math.round(input.billableSeconds ?? input.durationSeconds),
            ),
            estimatedCostUsd,
            transcriptJson: input.transcript,
            ...(input.sipHeaders ? { sipHeaders: input.sipHeaders } : {}),
            answeredAt: input.answeredAt ?? null,
            endedAt: input.endedAt ?? new Date(),
          },
        })
        .returning({ id: schema.cdrCalls.id });

      // 2. Insert Negotiation record if present
      let negotiationId: string | undefined;
      if (input.negotiation) {
        const [neg] = await tx
          .insert(schema.negotiations)
          .values({
            tenantId: input.tenantId,
            callId: cdr.id,
            contactId: validContactId,
            identityVerified: input.negotiation.identityVerified,
            offersPresented: input.negotiation.offersPresented ?? [],
            objectionsDetected: input.negotiation.objectionsDetected ?? [],
            ragChunkIds: input.negotiation.ragChunkIds ?? [],
            summary: input.negotiation.summary ?? null,
          })
          .returning({ id: schema.negotiations.id });
        negotiationId = neg.id;
      }

      // 3. Insert Payment Agreement with immutable SHA-256 evidenceHash if present
      let agreementId: string | undefined;
      if (input.paymentAgreement) {
        const firstDueDate = new Date(input.paymentAgreement.firstDueDate);
        const evidenceHash = createHash('sha256')
          .update(
            JSON.stringify({
              tenantId: input.tenantId,
              callId: cdr.id,
              contactId: validContactId,
              agreedAmountCop: input.paymentAgreement.agreedAmountCop,
              installmentsCount: input.paymentAgreement.installmentsCount,
              firstDueDate: firstDueDate.toISOString(),
              transcriptTurns: input.transcript.length,
            }),
          )
          .digest('hex');

        const [agr] = await tx
          .insert(schema.agreements)
          .values({
            tenantId: input.tenantId,
            callId: cdr.id,
            negotiationId: negotiationId ?? null,
            contactId: validContactId,
            status: 'accepted',
            agreedAmountCop: input.paymentAgreement.agreedAmountCop.toFixed(2),
            discountPct: (input.paymentAgreement.discountPct ?? 0).toFixed(2),
            installmentsCount: input.paymentAgreement.installmentsCount,
            firstDueDate,
            paymentChannel:
              input.paymentAgreement.paymentChannel ?? 'canal_oficial_banco',
            evidenceHash,
            notes: input.paymentAgreement.notes ?? null,
          })
          .returning({ id: schema.agreements.id });
        agreementId = agr.id;
      }

      // 4. Insert Token Usage records (STT / LLM / TTS)
      const usageItems = input.tokenUsage ?? [];
      if (usageItems.length > 0) {
        await tx.insert(schema.tokenUsage).values(
          usageItems.map((item) => ({
            tenantId: input.tenantId,
            callId: cdr.id,
            agentId: resolvedAgentId,
            provider: item.provider,
            model: item.model,
            operation: item.operation,
            inputTokens: Math.max(0, Math.round(item.inputTokens ?? 0)),
            outputTokens: Math.max(0, Math.round(item.outputTokens ?? 0)),
            sttSeconds: (item.sttSeconds ?? 0).toFixed(2),
            ttsCharacters: Math.max(0, Math.round(item.ttsCharacters ?? 0)),
            estimatedCostUsd: (item.estimatedCostUsd ?? 0).toFixed(6),
          })),
        );
      }

      // 5. Update Contact attempt stats & effective contact timestamp (Ley 2300)
      let contactAttemptsCount: number | undefined;
      let maxAttemptsPerContact: number | undefined;
      let contactIsDnc: boolean | undefined;
      let enforceLaw2300: boolean | undefined;

      if (validCampaignId) {
        const [camp] = await tx
          .select({
            maxAttemptsPerContact: schema.campaigns.maxAttemptsPerContact,
            enforceLaw2300: schema.campaigns.enforceLaw2300,
          })
          .from(schema.campaigns)
          .where(eq(schema.campaigns.id, validCampaignId))
          .limit(1);
        maxAttemptsPerContact = camp?.maxAttemptsPerContact;
        enforceLaw2300 = camp?.enforceLaw2300;
      }

      if (validContactId) {
        const contactStatus = deriveContactStatus(input);
        const isEffectiveContact =
          input.amdResult === 'human' &&
          (input.status === 'completed' ||
            input.status === 'answered' ||
            input.status === 'transferred');
        const now = new Date();

        const [updatedContact] = await tx
          .update(schema.contacts)
          .set({
            status: contactStatus,
            ...(input.direction === 'outbound'
              ? {
                  attemptsCount: sql`${schema.contacts.attemptsCount} + 1`,
                  lastAttemptAt: now,
                }
              : {}),
            ...(isEffectiveContact ? { lastEffectiveContactAt: now } : {}),
            ...(input.nextRetryAt !== undefined
              ? { nextRetryAt: input.nextRetryAt }
              : {}),
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.contacts.id, validContactId),
              eq(schema.contacts.tenantId, input.tenantId),
            ),
          )
          .returning({
            attemptsCount: schema.contacts.attemptsCount,
            isDnc: schema.contacts.isDnc,
          });

        contactAttemptsCount = updatedContact?.attemptsCount;
        contactIsDnc = updatedContact?.isDnc;
      }

      // 6. Append immutable hash-chained Audit Log entry
      const [latestAudit] = await tx
        .select({ entryHash: schema.auditLogs.entryHash })
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.tenantId, input.tenantId))
        .orderBy(desc(schema.auditLogs.createdAt))
        .limit(1);

      const prevHash = latestAudit?.entryHash ?? null;
      const auditPayload = {
        callId: cdr.id,
        roomName: input.livekitRoomName,
        status: input.status,
        amdResult: input.amdResult,
        dispositionCode: input.dispositionCode ?? null,
        agreementId: agreementId ?? null,
        tokenUsageCount: usageItems.length,
      };
      const entryHash = createHash('sha256')
        .update(`${prevHash ?? 'GENESIS'}:${JSON.stringify(auditPayload)}`)
        .digest('hex');

      const [audit] = await tx
        .insert(schema.auditLogs)
        .values({
          tenantId: input.tenantId,
          actorType: 'voicebot',
          actorId: `voicebot-${input.agentType}`,
          action: agreementId
            ? 'call.agreement_recorded'
            : 'call.report_recorded',
          entityType: 'cdr_call',
          entityId: cdr.id,
          correlationId: input.callId,
          payload: auditPayload,
          prevHash,
          entryHash,
        })
        .returning({ id: schema.auditLogs.id });

      return {
        persisted: true,
        cdrCallId: cdr.id,
        negotiationId,
        agreementId,
        tokenUsageCount: usageItems.length,
        auditLogId: audit.id,
        contactAttemptsCount,
        maxAttemptsPerContact,
        contactIsDnc,
        enforceLaw2300,
      };
    });
  }

  async updateContactNextRetryAt(
    tenantId: string,
    contactId: string,
    nextRetryAt: Date | null,
  ): Promise<void> {
    if (!isUuid(tenantId) || !isUuid(contactId)) {
      return;
    }

    await this.tenantContext.withTenant(tenantId, async (tx) => {
      await tx
        .update(schema.contacts)
        .set({
          nextRetryAt,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.contacts.id, contactId),
            eq(schema.contacts.tenantId, tenantId),
          ),
        );
    });
  }

  async getCallTrace(
    tenantId: string,
    callId: string,
  ): Promise<PersistedCallTrace | null> {
    if (!isUuid(tenantId) || !isUuid(callId)) {
      return null;
    }

    return this.tenantContext.withTenant(tenantId, async (tx) => {
      const [cdr] = await tx
        .select()
        .from(schema.cdrCalls)
        .where(
          and(
            eq(schema.cdrCalls.id, callId),
            eq(schema.cdrCalls.tenantId, tenantId),
          ),
        )
        .limit(1);

      if (!cdr) {
        return null;
      }

      // Ejecutar secuencialmente sobre la misma conexión de transacción RLS (evita paralelismo en pg Client)
      const negotiations = await tx
        .select({
          id: schema.negotiations.id,
          identityVerified: schema.negotiations.identityVerified,
          summary: schema.negotiations.summary,
          createdAt: schema.negotiations.createdAt,
        })
        .from(schema.negotiations)
        .where(
          and(
            eq(schema.negotiations.callId, cdr.id),
            eq(schema.negotiations.tenantId, tenantId),
          ),
        )
        .orderBy(desc(schema.negotiations.createdAt));

      const agreements = await tx
        .select({
          id: schema.agreements.id,
          status: schema.agreements.status,
          agreedAmountCop: schema.agreements.agreedAmountCop,
          discountPct: schema.agreements.discountPct,
          installmentsCount: schema.agreements.installmentsCount,
          firstDueDate: schema.agreements.firstDueDate,
          evidenceHash: schema.agreements.evidenceHash,
        })
        .from(schema.agreements)
        .where(
          and(
            eq(schema.agreements.callId, cdr.id),
            eq(schema.agreements.tenantId, tenantId),
          ),
        );

      const usageRows = await tx
        .select({
          inputTokens: schema.tokenUsage.inputTokens,
          outputTokens: schema.tokenUsage.outputTokens,
          sttSeconds: schema.tokenUsage.sttSeconds,
          ttsCharacters: schema.tokenUsage.ttsCharacters,
          estimatedCostUsd: schema.tokenUsage.estimatedCostUsd,
        })
        .from(schema.tokenUsage)
        .where(
          and(
            eq(schema.tokenUsage.callId, cdr.id),
            eq(schema.tokenUsage.tenantId, tenantId),
          ),
        );

      const auditRows = await tx
        .select({
          id: schema.auditLogs.id,
          actorType: schema.auditLogs.actorType,
          actorId: schema.auditLogs.actorId,
          action: schema.auditLogs.action,
          correlationId: schema.auditLogs.correlationId,
          entryHash: schema.auditLogs.entryHash,
          prevHash: schema.auditLogs.prevHash,
          createdAt: schema.auditLogs.createdAt,
        })
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.tenantId, tenantId),
            eq(schema.auditLogs.entityId, cdr.id),
          ),
        )
        .orderBy(desc(schema.auditLogs.createdAt));

      let contactSummary: PersistedCallTrace['contact'];
      if (cdr.contactId) {
        const [contact] = await tx
          .select({
            id: schema.contacts.id,
            status: schema.contacts.status,
            attemptsCount: schema.contacts.attemptsCount,
            isDnc: schema.contacts.isDnc,
            lastAttemptAt: schema.contacts.lastAttemptAt,
            lastEffectiveContactAt: schema.contacts.lastEffectiveContactAt,
            nextRetryAt: schema.contacts.nextRetryAt,
          })
          .from(schema.contacts)
          .where(
            and(
              eq(schema.contacts.id, cdr.contactId),
              eq(schema.contacts.tenantId, tenantId),
            ),
          )
          .limit(1);

        if (contact) {
          contactSummary = {
            id: contact.id,
            status: contact.status,
            attemptsCount: contact.attemptsCount,
            isDnc: contact.isDnc,
            lastAttemptAt: contact.lastAttemptAt?.toISOString() ?? null,
            lastEffectiveContactAt:
              contact.lastEffectiveContactAt?.toISOString() ?? null,
            nextRetryAt: contact.nextRetryAt?.toISOString() ?? null,
          };
        }
      }

      const tokenSummary = usageRows.reduce(
        (acc, row) => ({
          recordsCount: acc.recordsCount + 1,
          totalInputTokens: acc.totalInputTokens + Number(row.inputTokens ?? 0),
          totalOutputTokens:
            acc.totalOutputTokens + Number(row.outputTokens ?? 0),
          totalSttSeconds:
            acc.totalSttSeconds + Number(row.sttSeconds ?? 0),
          totalTtsCharacters:
            acc.totalTtsCharacters + Number(row.ttsCharacters ?? 0),
          totalEstimatedCostUsd:
            acc.totalEstimatedCostUsd + Number(row.estimatedCostUsd ?? 0),
        }),
        {
          recordsCount: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalSttSeconds: 0,
          totalTtsCharacters: 0,
          totalEstimatedCostUsd: 0,
        },
      );

      return {
        cdr: {
          id: cdr.id,
          tenantId: cdr.tenantId,
          campaignId: cdr.campaignId,
          contactId: cdr.contactId,
          agentId: cdr.agentId,
          agentType: cdr.agentType,
          direction: cdr.direction,
          status: cdr.status,
          fromNumber: cdr.fromNumber,
          toNumber: cdr.toNumber,
          livekitRoomName: cdr.livekitRoomName,
          livekitSipCallId: cdr.livekitSipCallId,
          sipHangupCause: cdr.sipHangupCause,
          amdResult: cdr.amdResult,
          dispositionCode: cdr.dispositionCode,
          durationSeconds: cdr.durationSeconds,
          billableSeconds: cdr.billableSeconds,
          estimatedCostUsd: cdr.estimatedCostUsd,
          transcriptCount: Array.isArray(cdr.transcriptJson)
            ? cdr.transcriptJson.length
            : 0,
          sipHeaders: (cdr.sipHeaders as Record<string, string>) ?? {},
          startedAt: cdr.startedAt.toISOString(),
          answeredAt: cdr.answeredAt?.toISOString() ?? null,
          endedAt: cdr.endedAt?.toISOString() ?? null,
        },
        contact: contactSummary,
        negotiations: negotiations.map((n) => ({
          id: n.id,
          identityVerified: n.identityVerified,
          summary: n.summary,
          createdAt: n.createdAt.toISOString(),
        })),
        agreements: agreements.map((a) => ({
          id: a.id,
          status: a.status,
          agreedAmountCop: a.agreedAmountCop,
          discountPct: a.discountPct,
          installmentsCount: a.installmentsCount,
          firstDueDate: a.firstDueDate.toISOString(),
          evidenceHash: a.evidenceHash,
        })),
        tokenUsage: tokenSummary,
        auditLogs: auditRows.map((row) => ({
          id: row.id,
          actorType: row.actorType,
          actorId: row.actorId,
          action: row.action,
          correlationId: row.correlationId,
          entryHash: row.entryHash,
          prevHash: row.prevHash,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    });
  }
}
