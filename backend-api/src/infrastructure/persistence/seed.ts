import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://synerjoy:synerjoy_dev@localhost:5432/synerjoy';

async function seed(): Promise<void> {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const db = drizzle(pool, { schema });

  try {
    // 1. Default SaaS Plan (Fase 1: 4 concurrent calls)
    const [plan] = await db
      .insert(schema.saasPlans)
      .values({
        code: 'starter-4c',
        name: 'Starter 4 Concurrentes',
        description:
          'Plan inicial Fase 1: hasta 4 llamadas simultáneas compartidas entre Inbound y Outbound (modo 2+2 o balanceo dinámico).',
        maxConcurrency: 4,
        monthlyMinutesLimit: 10000,
        monthlyTokenBudget: 10000000,
        intentAgentEnabled: true,
        ragAgentEnabled: true,
      })
      .onConflictDoUpdate({
        target: schema.saasPlans.code,
        set: { updatedAt: new Date() },
      })
      .returning();

    // 2. Default Demo Tenant (Synerjoy BPO)
    const [tenant] = await db
      .insert(schema.tenants)
      .values({
        planId: plan.id,
        slug: 'synerjoy-demo',
        name: 'Synerjoy BPO (Piloto)',
        taxId: '900000000-1',
        maxConcurrency: 4,
        concurrencyMode: 'dynamic',
        inboundPriority: true,
        timezone: 'America/Bogota',
        settings: {
          law2300Enabled: true,
          defaultCountryPrefix: '+57',
          defaultAgentType: 'intent',
          inboundDids: {
            ...(process.env.TWILIO_FROM_NUMBER
              ? { [process.env.TWILIO_FROM_NUMBER]: { agentType: 'intent' } }
              : {}),
            '+576015550100': { agentType: 'intent' },
            '+576015550200': { agentType: 'rag' },
          },
        },
      })
      .onConflictDoUpdate({
        target: schema.tenants.slug,
        set: { updatedAt: new Date() },
      })
      .returning();

    // 3. VoiceBot Agente 1 (Intenciones — Determinístico)
    const [intentAgent] = await db
      .insert(schema.agents)
      .values({
        tenantId: tenant.id,
        name: 'Agente 1 — Cobranza Intenciones',
        type: 'intent',
        livekitAgentName: 'synerjoy-cobranza-agent',
        systemPrompt:
          'Eres un asesor virtual de cobranza de Synerjoy BPO en español colombiano. Verifica identidad con los últimos 4 dígitos del documento antes de revelar saldos u ofertas, y usa exclusivamente las herramientas determinísticas.',
        guardrailsConfig: {
          requireIdentityVerification: true,
          maxDiscountPct: 30,
          enforceLaw2300: true,
        },
      })
      .onConflictDoUpdate({
        target: [schema.agents.tenantId, schema.agents.name],
        set: { updatedAt: new Date() },
      })
      .returning();

    // 4. VoiceBot Agente 2 (IA Generativa + RAG)
    await db
      .insert(schema.agents)
      .values({
        tenantId: tenant.id,
        name: 'Agente 2 — Cobranza IA + RAG',
        type: 'generative_rag',
        livekitAgentName: 'synerjoy-voicebot-rag',
        systemPrompt:
          'Eres un asesor especialista en negociación de cartera de Synerjoy BPO en español colombiano. Responde objeciones apoyándote exclusivamente en los fragmentos vigentes recuperados de la base de conocimiento Markdown del tenant.',
        guardrailsConfig: {
          requireIdentityVerification: true,
          ragTopK: 4,
          ragMinSimilarity: 0.72,
          enforceLaw2300: true,
        },
      })
      .onConflictDoNothing({
        target: [schema.agents.tenantId, schema.agents.name],
      });

    // 5. Demo Campaign & Contact for E2E Sprint 3 validation
    const [existingCampaign] = await db
      .select()
      .from(schema.campaigns)
      .where(eq(schema.campaigns.tenantId, tenant.id))
      .limit(1);

    const demoCampaign =
      existingCampaign ??
      (
        await db
          .insert(schema.campaigns)
          .values({
            tenantId: tenant.id,
            agentId: intentAgent.id,
            name: 'Campaña Piloto Mora Temprana (Sprint 3)',
            portfolioName: 'Banco Aliado Demo',
            status: 'active',
            maxAttemptsPerContact: 3,
            maxCallsPerSecond: 2,
            enforceLaw2300: true,
          })
          .returning()
      )[0];

    const [demoContact] = await db
      .insert(schema.contacts)
      .values({
        tenantId: tenant.id,
        campaignId: demoCampaign.id,
        externalRef: 'OBL-2026-88412',
        firstName: 'Carlos Andrés Gómez',
        documentLast4: '8912',
        phoneE164: '+573001234567',
        totalDebtCop: '1850000.00',
        daysOverdue: 38,
        maxDiscountPct: '20.00',
        extraPayload: {
          entidad_mandante: 'Banco Aliado',
          producto: 'Tarjeta de Crédito Clásica',
          max_cuotas: 3,
        },
      })
      .onConflictDoUpdate({
        target: [schema.contacts.campaignId, schema.contacts.externalRef],
        set: { updatedAt: new Date() },
      })
      .returning();

    // 6. Initial Audit Log entry (append-only hash chain root)
    const entryHash = createHash('sha256')
      .update(`${tenant.id}:seed:init`)
      .digest('hex');

    await db.insert(schema.auditLogs).values({
      tenantId: tenant.id,
      actorType: 'system',
      actorId: 'seed-script',
      action: 'tenant.seeded',
      entityType: 'tenant',
      entityId: tenant.id,
      payload: { slug: tenant.slug, planCode: plan.code },
      prevHash: null,
      entryHash,
    });

    console.log(
      `Seed completed: plan=${plan.code}, tenant=${tenant.slug} (${tenant.id}), campaign=${demoCampaign.id}, contact=${demoContact.id}`,
    );
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
