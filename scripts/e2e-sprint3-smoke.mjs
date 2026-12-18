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
  console.log('5. Estado final outbound verificado en Redis:', finalState.status);

  console.log('6. Validando flujo SIP Inbound via POST /internal/inbound/resolve...');
  const inboundRoomName = `inbound-_+573001234567_${randomUUID().slice(0, 8)}`;
  const inboundResolveBody = JSON.stringify({
    roomName: inboundRoomName,
    fromNumber: '+573001234567',
    toNumber: '+576015550100',
    livekitSipCallId: `SCL_SMOKE_${randomUUID().slice(0, 8)}`,
    tenantId: TENANT_ID,
    sipHeaders: {
      'sip.h.X-Synerjoy-Tenant': TENANT_ID,
      'sip.h.X-Agent-Type': 'intent',
    },
  });
  const inboundRes = await assertJson(`${BACKEND_URL}/internal/inbound/resolve`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...sign(inboundResolveBody),
    },
    body: inboundResolveBody,
  });
  if (!inboundRes.accepted || !inboundRes.callId || inboundRes.direction !== 'inbound') {
    throw new Error(`Unexpected inbound resolve response: ${JSON.stringify(inboundRes)}`);
  }
  console.log(
    '   inbound resuelto callId:',
    inboundRes.callId,
    'agentType:',
    inboundRes.agentType,
    'callerIdentified:',
    inboundRes.callerIdentified,
    'leaseId:',
    inboundRes.leaseId ?? 'n/a',
  );

  const inboundLiveState = await assertJson(
    `${BACKEND_URL}/calls/${inboundRes.tenantId}/${inboundRes.callId}/state`,
  );
  console.log('   estado inbound en Redis:', inboundLiveState.status);

  console.log('7. Cerrando llamada Inbound via POST /internal/calls/:callId/report...');
  const inboundReportBody = JSON.stringify({
    tenantId: inboundRes.tenantId,
    campaignId: inboundRes.campaignId,
    contactId: inboundRes.contactId,
    agentType: inboundRes.agentType,
    direction: 'inbound',
    status: 'completed',
    amdResult: 'human',
    fromNumber: inboundRes.fromNumber,
    toNumber: inboundRes.toNumber,
    livekitRoomName: inboundRoomName,
    dispositionCode: 'PROMESA_PAGO',
    durationSeconds: 54,
    leaseId: inboundRes.leaseId,
    concurrencyResource: inboundRes.concurrencyResource,
    sipHeaders: inboundRes.sipHeaders,
    transcript: [
      { role: 'assistant', text: 'Gracias por comunicarte con Synerjoy, habla Camila.' },
      { role: 'user', text: 'Hola, llamo para acordar el pago de mi tarjeta, cédula 8912.' },
    ],
    negotiation: {
      identityVerified: true,
      summary: 'Llamada entrante resuelta y cerrada en smoke test E2E',
    },
  });
  const inboundReportRes = await assertJson(
    `${BACKEND_URL}/internal/calls/${inboundRes.callId}/report`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...sign(inboundReportBody),
      },
      body: inboundReportBody,
    },
  );
  console.log('   reporte inbound resultado:', inboundReportRes);

  const inboundFinalState = await assertJson(
    `${BACKEND_URL}/calls/${inboundRes.tenantId}/${inboundRes.callId}/state`,
  );
  console.log('8. Estado final inbound verificado en Redis:', inboundFinalState.status);

  console.log('9. Validando AMD buzón de voz -> reintento automático Ley 2300 + trazabilidad...');
  const amdContactId = `contact-amd-${randomUUID().slice(0, 8)}`;
  const amdDispatch = await assertJson(`${BACKEND_URL}/calls/outbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenantId: TENANT_ID,
      campaignId: CAMPAIGN_ID,
      contactId: amdContactId,
      destinationE164: '+573001234567',
      agentType: 'intent',
      idempotencyKey: `smoke-amd-${randomUUID()}`,
    }),
  });
  await new Promise((r) => setTimeout(r, 1500));
  const amdLiveState = await assertJson(
    `${BACKEND_URL}/calls/${TENANT_ID}/${amdDispatch.callId}/state`,
  );
  const amdReportBody = JSON.stringify({
    tenantId: TENANT_ID,
    campaignId: CAMPAIGN_ID,
    contactId: amdContactId,
    agentType: 'intent',
    direction: 'outbound',
    status: 'voicemail',
    amdResult: 'machine',
    toNumber: '+573001234567',
    livekitRoomName: amdLiveState.roomName ?? `smoke-amd-${amdDispatch.callId}`,
    dispositionCode: 'BUZON_VOZ_AMD',
    durationSeconds: 3,
    leaseId: amdLiveState.metadata?.leaseId,
    concurrencyResource: amdLiveState.metadata?.concurrencyResource,
  });
  const amdReportRes = await assertJson(
    `${BACKEND_URL}/internal/calls/${amdDispatch.callId}/report`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': amdDispatch.callId,
        ...sign(amdReportBody),
      },
      body: amdReportBody,
    },
  );
  if (!amdReportRes.retryScheduled || amdReportRes.retryReason !== 'voicemail_amd' || !amdReportRes.retryCallId) {
    throw new Error(`Expected AMD voicemail retry to be scheduled, got: ${JSON.stringify(amdReportRes)}`);
  }
  console.log(
    '   AMD retry programado:',
    amdReportRes.retryJobId,
    'retryCallId:',
    amdReportRes.retryCallId,
    'nextRetryAt:',
    amdReportRes.nextRetryAt,
  );

  const amdTrace = await assertJson(
    `${BACKEND_URL}/calls/${TENANT_ID}/${amdDispatch.callId}/trace`,
  );
  if (amdTrace.liveState?.status !== 'voicemail') {
    throw new Error(`Expected trace status=voicemail, got: ${JSON.stringify(amdTrace.liveState)}`);
  }
  const retryState = await assertJson(
    `${BACKEND_URL}/calls/${TENANT_ID}/${amdReportRes.retryCallId}/state`,
  );
  if (retryState.status !== 'queued' || retryState.metadata?.retryOfCallId !== amdDispatch.callId) {
    throw new Error(`Unexpected retry Redis state: ${JSON.stringify(retryState)}`);
  }
  console.log(
    '   Trazabilidad verificada: transiciones=',
    (amdTrace.liveState?.transitions ?? []).map((t) => `${t.from ?? 'init'}->${t.to}`).join(' | '),
  );

  console.log('10. Validando que fallo SIP permanente (404 Not Found) NO programe reintento...');
  const permFailCallId = randomUUID();
  const permFailBody = JSON.stringify({
    tenantId: TENANT_ID,
    campaignId: CAMPAIGN_ID,
    contactId: `contact-404-${randomUUID().slice(0, 8)}`,
    agentType: 'intent',
    direction: 'outbound',
    status: 'failed',
    amdResult: 'unknown',
    sipHangupCause: '404 Not Found',
    toNumber: '+573001234567',
    livekitRoomName: `smoke-404-${permFailCallId}`,
    dispositionCode: 'FALLO_SIP_PERMANENTE',
    durationSeconds: 0,
  });
  const permFailRes = await assertJson(
    `${BACKEND_URL}/internal/calls/${permFailCallId}/report`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': permFailCallId,
        ...sign(permFailBody),
      },
      body: permFailBody,
    },
  );
  if (permFailRes.retryScheduled || permFailRes.retryReason !== 'permanent_sip_failure') {
    throw new Error(`Expected permanent_sip_failure without retry, got: ${JSON.stringify(permFailRes)}`);
  }
  console.log('   Fallo SIP 404 bloqueado para reintento:', permFailRes.retryReason);

  console.log('11. Verificando métricas Prometheus de outcomes, reintentos y transiciones...');
  const metricsRes = await fetch(`${BACKEND_URL}/metrics`);
  if (!metricsRes.ok) {
    throw new Error(`HTTP ${metricsRes.status} fetching /metrics`);
  }
  const metricsText = await metricsRes.text();
  for (const metricName of [
    'synerjoy_calls_outcomes_total',
    'synerjoy_call_retries_total',
    'synerjoy_call_state_transitions_total',
    'synerjoy_inbound_calls_resolved_total',
  ]) {
    if (!metricsText.includes(metricName)) {
      throw new Error(`Missing Prometheus metric: ${metricName}`);
    }
  }
  console.log('   Métricas Prometheus OK!');
  console.log('E2E Sprint 3 smoke test (Outbound + Inbound + AMD/Reintentos + Trazabilidad) COMPLETADO!');
}

main().catch((err) => {
  console.error('E2E Sprint 3 smoke test FAILED:', err);
  process.exit(1);
});
