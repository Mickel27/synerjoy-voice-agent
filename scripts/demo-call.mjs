/**
 * Script interactivo de demostración E2E para Sprint 3 (Outbound e Inbound reales).
 *
 * Uso:
 *   # Prueba 1 — Outbound (Marcador -> LiveKit -> Twilio -> Cliente -> VoiceBot -> PostgreSQL)
 *   node scripts/demo-call.mjs outbound +573146739298
 *
 *   # Prueba 2 — Inbound (Cliente -> Twilio -> LiveKit -> VoiceBot -> PostgreSQL)
 *   node scripts/demo-call.mjs inbound +573146739298
 *
 * Variables opcionales:
 *   BACKEND_URL=http://localhost:3000
 *   TWILIO_FROM_NUMBER=+16602286985
 *   POSTGRES_CONTAINER=synerjoy-postgres
 *   POSTGRES_USER=synerjoy
 *   POSTGRES_DB=synerjoy
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND_URL = process.env.BACKEND_URL ?? 'http://localhost:3000';
const POSTGRES_CONTAINER = process.env.POSTGRES_CONTAINER ?? 'synerjoy-postgres';
const POSTGRES_USER = process.env.POSTGRES_USER ?? 'synerjoy';
const POSTGRES_DB = process.env.POSTGRES_DB ?? 'synerjoy';

function readEnvValue(filePath, key) {
  try {
    const content = readFileSync(filePath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx > 0 && trimmed.slice(0, idx).trim() === key) {
        return trimmed.slice(idx + 1).trim();
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function normalizePhone(raw) {
  const cleaned = String(raw ?? '').replace(/[\s()-]/g, '');
  if (!/^\+\d{10,15}$/.test(cleaned)) {
    throw new Error(
      `Número inválido "${raw}". Usa formato E.164, ej: +573146739298`,
    );
  }
  return cleaned;
}

function psql(sql) {
  return execFileSync(
    'docker',
    [
      'exec',
      POSTGRES_CONTAINER,
      'psql',
      '-U',
      POSTGRES_USER,
      '-d',
      POSTGRES_DB,
      '-t',
      '-A',
      '-F',
      '|',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

function getDemoEntities() {
  const row = psql(
    "SELECT t.id, c.id, ct.id, ct.first_name, ct.document_last4, ct.total_debt_cop " +
      "FROM tenants t " +
      "JOIN campaigns c ON c.tenant_id = t.id " +
      "JOIN contacts ct ON ct.campaign_id = c.id " +
      "WHERE t.slug = 'synerjoy-demo' LIMIT 1;",
  );
  if (!row) {
    throw new Error(
      'No se encontró el tenant/contacto demo en PostgreSQL. Ejecuta `npm run db:seed` en backend-api.',
    );
  }
  const [tenantId, campaignId, contactId, firstName, documentLast4, totalDebt] =
    row.split('|');
  return {
    tenantId,
    campaignId,
    contactId,
    firstName,
    documentLast4,
    totalDebt,
  };
}

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${url}: ${text}`);
  }
  return JSON.parse(text);
}

function printTraceSummary(trace) {
  const live = trace.liveState;
  const cdr = trace.persisted?.cdr;
  const contact = trace.persisted?.contact;
  const negotiation = trace.persisted?.negotiations?.[0];
  const agreement = trace.persisted?.agreements?.[0];
  const tokens = trace.persisted?.tokenUsage;
  const audit = trace.persisted?.auditLogs?.[0];

  console.log('\n==================== RESUMEN DE TRAZABILIDAD ====================');
  console.log(`Call ID:            ${trace.callId}`);
  console.log(`Dirección:          ${cdr?.direction ?? live?.metadata?.direction ?? 'n/a'}`);
  console.log(`Estado final:       ${cdr?.status ?? live?.status ?? 'n/a'} (AMD: ${cdr?.amdResult ?? live?.metadata?.amdResult ?? 'n/a'})`);
  console.log(`Origen -> Destino:  ${cdr?.fromNumber ?? 'n/a'} -> ${cdr?.toNumber ?? 'n/a'}`);
  console.log(`LiveKit SIP ID:     ${cdr?.livekitSipCallId ?? 'n/a'}`);
  console.log(`Twilio CallSid:     ${cdr?.sipHeaders?.['x-twilio-callsid'] ?? 'n/a'}`);
  console.log(`Duración / Turnos:  ${cdr?.durationSeconds ?? 0} s / ${cdr?.transcriptCount ?? 0} turnos`);
  console.log(`Tipificación:       ${cdr?.dispositionCode ?? 'n/a'}`);
  if (live?.transitions?.length) {
    console.log(
      `Transiciones Redis: ${live.transitions.map((t) => `${t.from ?? 'init'}->${t.to}(${t.source ?? 'n/a'})`).join(' | ')}`,
    );
  }
  if (negotiation) {
    console.log(
      `Negociación:        identidad=${negotiation.identityVerified} | ${negotiation.summary ?? ''}`,
    );
  }
  if (agreement) {
    console.log(
      `Acuerdo de pago:    $${Number(agreement.agreedAmountCop).toLocaleString('es-CO')} COP (${agreement.discountPct}% desc, ${agreement.installmentsCount} cuota(s), vence ${agreement.firstDueDate.slice(0, 10)})`,
    );
    console.log(`Evidence SHA-256:   ${agreement.evidenceHash}`);
  }
  if (contact) {
    console.log(
      `Contacto (RLS):     status=${contact.status} | intentos=${contact.attemptsCount} | nextRetryAt=${contact.nextRetryAt ?? 'null'}`,
    );
  }
  if (tokens) {
    console.log(
      `Token Usage:        ${tokens.recordsCount} regs | in=${tokens.totalInputTokens} out=${tokens.totalOutputTokens} | STT=${Number(tokens.totalSttSeconds).toFixed(1)}s | TTS=${tokens.totalTtsCharacters} chars`,
    );
  }
  if (audit) {
    console.log(
      `Audit Log (Hash):   ${audit.action} | entryHash=${audit.entryHash.slice(0, 16)}... (prev=${audit.prevHash ? audit.prevHash.slice(0, 16) + '...' : 'GENESIS'})`,
    );
  }
  console.log('=================================================================\n');
}

async function runOutbound(phoneE164) {
  const demo = getDemoEntities();

  console.log(`1. Reseteando contacto demo (${demo.firstName}, cédula *${demo.documentLast4}) con número ${phoneE164}...`);
  psql(
    `UPDATE contacts SET attempts_count = 0, status = 'pending', last_attempt_at = NULL, last_effective_contact_at = NULL, next_retry_at = NULL, phone_e164 = '${phoneE164}' WHERE id = '${demo.contactId}';`,
  );

  console.log('2. Encolando llamada saliente vía POST /calls/outbound...');
  const dispatch = await fetchJson(`${BACKEND_URL}/calls/outbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenantId: demo.tenantId,
      campaignId: demo.campaignId,
      contactId: demo.contactId,
      destinationE164: phoneE164,
      agentType: 'intent',
      idempotencyKey: `demo-out-${randomUUID()}`,
    }),
  });

  console.log(`   callId: ${dispatch.callId} (debe sonar en ${phoneE164} en unos segundos)`);
  console.log(`   Tip: confirma nombre "${demo.firstName}" y últimos 4 dígitos "${demo.documentLast4}".`);
  console.log('3. Monitoreando estado hasta el cierre y persistencia en PostgreSQL...');

  let lastStatus = '';
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2500));
    try {
      const trace = await fetchJson(
        `${BACKEND_URL}/calls/${demo.tenantId}/${dispatch.callId}/trace`,
      );
      const currentStatus = trace.liveState?.status ?? 'unknown';
      if (currentStatus !== lastStatus) {
        console.log(`   [${new Date().toLocaleTimeString()}] estado=${currentStatus}`);
        lastStatus = currentStatus;
      }
      if (trace.persisted?.cdr) {
        printTraceSummary(trace);
        return;
      }
    } catch {
      // esperar a que exista el estado
    }
  }
  throw new Error('Timeout esperando cierre y persistencia de la llamada saliente.');
}

async function runInbound(phoneE164) {
  const demo = getDemoEntities();
  const twilioNumber =
    process.env.TWILIO_FROM_NUMBER ??
    readEnvValue(resolve('voice-agent', '.env'), 'TWILIO_FROM_NUMBER') ??
    '+16602286985';

  console.log(`1. Asociando ${phoneE164} al titular demo (${demo.firstName}, cédula *${demo.documentLast4}) en PostgreSQL...`);
  psql(
    `UPDATE contacts SET phone_e164 = '${phoneE164}', updated_at = NOW() WHERE id = '${demo.contactId}';`,
  );

  const baselineRow = psql(
    "SELECT COALESCE(MAX(created_at), '1970-01-01'::timestamptz)::text FROM cdr_calls WHERE direction = 'inbound';",
  );

  console.log('\n2. ¡Listo para recibir la llamada entrante!');
  console.log(`   👉 Marca desde ${phoneE164} al número Twilio: ${twilioNumber}`);
  console.log(`   👉 Camila te reconocerá como "${demo.firstName}" (últimos 4 dígitos: "${demo.documentLast4}").`);
  console.log('3. Esperando que entre la llamada y se persista el CDR inbound en PostgreSQL...\n');

  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2500));
    const newCallId = psql(
      `SELECT id FROM cdr_calls WHERE direction = 'inbound' AND created_at > '${baselineRow}'::timestamptz ORDER BY created_at DESC LIMIT 1;`,
    );
    if (newCallId) {
      const trace = await fetchJson(
        `${BACKEND_URL}/calls/${demo.tenantId}/${newCallId}/trace`,
      );
      printTraceSummary(trace);
      return;
    }
  }
  throw new Error('Timeout esperando que se registre la llamada entrante en PostgreSQL.');
}

async function main() {
  const [mode, rawPhone] = process.argv.slice(2);
  if (!mode || !['outbound', 'inbound'].includes(mode) || !rawPhone) {
    console.log('Uso:');
    console.log('  node scripts/demo-call.mjs outbound +573146739298');
    console.log('  node scripts/demo-call.mjs inbound +573146739298');
    process.exit(1);
  }

  const phoneE164 = normalizePhone(rawPhone);
  if (mode === 'outbound') {
    await runOutbound(phoneE164);
  } else {
    await runInbound(phoneE164);
  }
}

main().catch((err) => {
  console.error('Error:', err.message ?? err);
  process.exit(1);
});
