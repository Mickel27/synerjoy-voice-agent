import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  CallReportRepositoryPort,
  DialerAuthorizationContext,
  PersistCallReportInput,
  PersistCallReportResult,
} from '../../domain/ports/call-report.repository.port';
import * as schema from './schema';
import { TenantContextService } from './tenant-context.service';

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

  constructor(private readonly tenantContext: TenantContextService) {}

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
          const totalDebt = Number(contact.totalDebtCop);
          const maxDiscountPct = Number(contact.maxDiscountPct);
          const pisoMinimo = Math.round(totalDebt * (1 - maxDiscountPct / 100));
          const extra = contact.extraPayload ?? {};

          contactInfo = {
            id: contact.id,
            isDnc: contact.isDnc,
            attemptsCount: contact.attemptsCount,
            lastEffectiveContactAt: contact.lastEffectiveContactAt ?? null,
            metadata: {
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
            },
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
            attemptsCount: sql`${schema.contacts.attemptsCount} + 1`,
            lastAttemptAt: now,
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
}
