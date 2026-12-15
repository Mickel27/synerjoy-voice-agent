/**
 * Smoke test E2E del Sprint 3 contra los 5 contenedores de `docker compose up -d`.
 *
 * Uso:
 *   node scripts/e2e-sprint3-smoke.mjs
 *
 * Variables opcionales:
 *   BACKEND_URL=http://localhost:3000
 *   DIALER_URL=http://localhost:3001
 *   VOICEBOT_URL=http://localhost:8081
 *   INTERNAL_SERVICE_SECRET=synerjoy-dev-internal-secret-change-me
 *   TENANT_ID=<uuid del tenant seedeado o smoke-tenant>
 *   CAMPAIGN_ID=<uuid de la campaña seedeada o smoke-campaign>
 *   CONTACT_ID=<uuid del contacto seedeado o smoke-contact>
 */
import { createHmac, randomUUID } from 'node:crypto';

const BACKEND_URL = process.env.BACKEND_URL ?? 'http://localhost:3000';
const DIALER_URL = process.env.DIALER_URL ?? 'http://localhost:3001';
const VOICEBOT_URL = process.env.VOICEBOT_URL ?? 'http://localhost:8081';
const SECRET =
  process.env.INTERNAL_SERVICE_SECRET ??
  'synerjoy-dev-internal-secret-change-me';

const TENANT_ID = process.env.TENANT_ID ?? 'tenant-smoke-sprint3';
const CAMPAIGN_ID = process.env.CAMPAIGN_ID ?? 'camp-smoke-sprint3';
const CONTACT_ID = process.env.CONTACT_ID ?? 'contact-smoke-sprint3';

function sign(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', SECRET)
    .update(`${ts}.${rawBody}`)
    .digest('hex');
  return {
    'x-synerjoy-timestamp': String(ts),
    'x-synerjoy-signature': sig,
  };
}

async function assertJson(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${url}: ${text}`);
  }
  return JSON.parse(text);
}

async function main() {
  console.log('1. Verificando salud de backend-api, outbound-dialer y voicebot-intent...');
  const [backendHealth, dialerHealth, voicebotHealth] = await Promise.all([
    assertJson(`${BACKEND_URL}/health/ready`),
    assertJson(`${DIALER_URL}/health`),
    assertJson(`${VOICEBOT_URL}/health`),
  ]);
  console.log('   backend-api:', backendHealth.status);
  console.log('   outbound-dialer:', dialerHealth.status);
  console.log('   voicebot-intent:', voicebotHealth.status, `(${voicebotHealth.mode})`);

  console.log('2. Encolando llamada saliente via POST /calls/outbound...');
  const dispatch = await assertJson(`${BACKEND_URL}/calls/outbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenantId: TENANT_ID,
      campaignId: CAMPAIGN_ID,
      contactId: CONTACT_ID,
      destinationE164: '+573001234567',
      agentType: 'intent',
      idempotencyKey: `smoke-${randomUUID()}`,
      metadata: {
        nombre_deudor: 'Carlos Andrés Gómez',
        id_obligacion: 'OBL-2026-88412',
      },
    }),
  });
  console.log('   callId:', dispatch.callId, 'jobId:', dispatch.jobId);

  console.log('3. Esperando procesamiento del contenedor outbound-dialer...');
  await new Promise((r) => setTimeout(r, 1500));
  const liveState = await assertJson(
    `${BACKEND_URL}/calls/${TENANT_ID}/${dispatch.callId}/state`,
  );
  console.log('   estado en Redis:', liveState.status, 'room:', liveState.roomName ?? 'n/a');

  console.log('4. Enviando reporte de cierre firmado con HMAC-SHA256...');
  const reportBody = JSON.stringify({
    tenantId: TENANT_ID,
    campaignId: CAMPAIGN_ID,
    contactId: CONTACT_ID,
    agentType: 'intent',
    direction: 'outbound',
    status: 'completed',
    amdResult: 'human',
    toNumber: '+573001234567',
    livekitRoomName: liveState.roomName ?? `smoke-room-${dispatch.callId}`,
    dispositionCode: 'PROMESA_PAGO',
    durationSeconds: 78,
    leaseId: liveState.metadata?.leaseId,
    concurrencyResource: liveState.metadata?.concurrencyResource,
    transcript: [
      { role: 'assistant', text: 'Buenas tardes, habla Camila de Synerjoy.' },
      { role: 'user', text: 'Sí, mis últimos 4 dígitos son 8912, pago el viernes.' },
    ],
    negotiation: {
      identityVerified: true,
      summary: 'Acuerdo de pago confirmado en smoke test E2E',
    },
    paymentAgreement: {
      agreedAmountCop: 1480000,
      discountPct: 20,
      installmentsCount: 1,
      firstDueDate: '2026-12-20',
      paymentChannel: 'PSE',
    },
    tokenUsage: [
      {
        provider: 'google',
        model: 'gemini-2.5-flash',
        operation: 'llm',
        inputTokens: 420,
        outputTokens: 110,
        estimatedCostUsd: 0.0004,
      },
    ],
  });

  const reportRes = await assertJson(
    `${BACKEND_URL}/internal/calls/${dispatch.callId}/report`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...sign(reportBody),
      },
      body: reportBody,
    },
  );
  console.log('   reporte resultado:', reportRes);

  const finalState = await assertJson(
    `${BACKEND_URL}/calls/${TENANT_ID}/${dispatch.callId}/state`,
  );
  console.log('5. Estado final verificado en Redis:', finalState.status);
  console.log('E2E Sprint 3 smoke test COMPLETADO!');
}

main().catch((err) => {
  console.error('E2E Sprint 3 smoke test FAILED:', err);
  process.exit(1);
});
