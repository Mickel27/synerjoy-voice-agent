import { AgentKind } from '../concurrency/concurrency-pool.policy';

export interface TenantInboundDidRule {
  agentType?: AgentKind;
  campaignId?: string;
}

export interface TenantInboundSettings {
  defaultCountryPrefix?: string;
  defaultAgentType?: AgentKind;
  inboundDids?: string[] | Record<string, TenantInboundDidRule>;
}

export interface ParsedInboundSipHeaders {
  normalizedHeaders: Record<string, string>;
  tenantHint?: string;
  campaignId?: string;
  agentType?: AgentKind;
  documentLast4?: string;
  obligationRef?: string;
}

export interface InboundRoutingDecision {
  agentType: AgentKind;
  campaignId?: string;
  routingReason: string;
}

/**
 * Normaliza un número telefónico o SIP URI (ej. `sip:+573001234567@pstn.twilio.com`,
 * `tel:+573001234567`, `3001234567`, `+57 300 123 4567`) a formato E.164.
 */
export function normalizePhoneToE164(
  raw?: string | null,
  defaultCountryPrefix = '+57',
): string {
  if (!raw) {
    return '';
  }

  let cleaned = raw.trim();
  if (!cleaned) {
    return '';
  }

  // Extraer parte de usuario de URIs sip:/sips:/tel:
  cleaned = cleaned.replace(/^(?:sips?|tel):/i, '');
  const atIndex = cleaned.indexOf('@');
  if (atIndex !== -1) {
    cleaned = cleaned.slice(0, atIndex);
  }
  const semiIndex = cleaned.indexOf(';');
  if (semiIndex !== -1) {
    cleaned = cleaned.slice(0, semiIndex);
  }

  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) {
    return '';
  }

  if (hasPlus) {
    return `+${digits}`;
  }

  if (digits.startsWith('00') && digits.length > 4) {
    return `+${digits.slice(2)}`;
  }

  const normalizedPrefix = defaultCountryPrefix.startsWith('+')
    ? defaultCountryPrefix
    : `+${defaultCountryPrefix}`;
  const prefixDigits = normalizedPrefix.replace(/\D/g, '');

  // Si ya trae código de país sin '+' (ej. 573001234567 o 14155551234)
  if (
    prefixDigits &&
    digits.startsWith(prefixDigits) &&
    digits.length >= prefixDigits.length + 7
  ) {
    return `+${digits}`;
  }

  // Número local colombiano de 10 dígitos (ej. 3001234567 o 6012345678)
  if (digits.length === 10 && prefixDigits) {
    return `${normalizedPrefix}${digits}`;
  }

  return `+${digits}`;
}

export function normalizeAgentTypeHint(
  value?: string | null,
): AgentKind | undefined {
  if (!value) {
    return undefined;
  }
  const lowered = value.trim().toLowerCase();
  if (
    lowered === 'rag' ||
    lowered === 'generative_rag' ||
    lowered === 'agent2' ||
    lowered === 'agente2' ||
    lowered === 'synerjoy-voicebot-rag'
  ) {
    return 'rag';
  }
  if (
    lowered === 'intent' ||
    lowered === 'agent1' ||
    lowered === 'agente1' ||
    lowered === 'synerjoy-cobranza-agent'
  ) {
    return 'intent';
  }
  return undefined;
}

/**
 * Normaliza cabeceras SIP provenientes de Twilio/PBX/IVR o atributos LiveKit (`sip.h.*`)
 * y extrae pistas de enrutamiento (tenant, campaña, tipo de agente, documento IVR, obligación).
 */
export function parseInboundSipHeaders(
  rawHeaders?: Record<string, string> | null,
): ParsedInboundSipHeaders {
  const normalizedHeaders: Record<string, string> = {};
  if (!rawHeaders) {
    return { normalizedHeaders };
  }

  for (const [rawKey, rawValue] of Object.entries(rawHeaders)) {
    if (typeof rawValue !== 'string') continue;
    const value = rawValue.trim();
    if (!value) continue;

    let key = rawKey.trim().toLowerCase();
    if (key.startsWith('sip.h.')) {
      key = key.slice('sip.h.'.length);
    }
    if (!key) continue;
    normalizedHeaders[key] = value;
  }

  const tenantHint =
    normalizedHeaders['x-synerjoy-tenant'] ??
    normalizedHeaders['x-tenant-id'] ??
    normalizedHeaders['x-tenant-slug'];

  const campaignId =
    normalizedHeaders['x-synerjoy-campaign'] ??
    normalizedHeaders['x-campaign-id'];

  const agentType = normalizeAgentTypeHint(
    normalizedHeaders['x-agent-type'] ??
      normalizedHeaders['x-synerjoy-agent-type'] ??
      normalizedHeaders['x-synerjoy-agent'],
  );

  const rawDoc =
    normalizedHeaders['x-synerjoy-document'] ??
    normalizedHeaders['x-ivr-document'] ??
    normalizedHeaders['x-document-last4'];
  const docDigits = rawDoc ? rawDoc.replace(/\D/g, '') : '';
  const documentLast4 =
    docDigits.length >= 4 ? docDigits.slice(-4) : undefined;

  const obligationRef =
    normalizedHeaders['x-synerjoy-obligation'] ??
    normalizedHeaders['x-obligation-id'];

  return {
    normalizedHeaders,
    tenantHint,
    campaignId,
    agentType,
    documentLast4,
    obligationRef,
  };
}

/**
 * Busca si un DID (número destino marcado por el cliente) coincide con la configuración
 * `settings.inboundDids` de un tenant.
 */
export function matchTenantDidRule(
  settings: Record<string, unknown> | null | undefined,
  normalizedToNumber: string,
): { matched: boolean; rule?: TenantInboundDidRule } {
  if (!settings || !normalizedToNumber) {
    return { matched: false };
  }

  const defaultPrefix =
    typeof settings.defaultCountryPrefix === 'string'
      ? settings.defaultCountryPrefix
      : '+57';
  const inboundDids = settings.inboundDids;

  if (Array.isArray(inboundDids)) {
    for (const entry of inboundDids) {
      if (
        typeof entry === 'string' &&
        normalizePhoneToE164(entry, defaultPrefix) === normalizedToNumber
      ) {
        return { matched: true };
      }
    }
    return { matched: false };
  }

  if (inboundDids && typeof inboundDids === 'object') {
    for (const [didKey, ruleVal] of Object.entries(
      inboundDids as Record<string, unknown>,
    )) {
      if (normalizePhoneToE164(didKey, defaultPrefix) === normalizedToNumber) {
        const ruleObj =
          ruleVal && typeof ruleVal === 'object'
            ? (ruleVal as Record<string, unknown>)
            : {};
        return {
          matched: true,
          rule: {
            agentType: normalizeAgentTypeHint(
              typeof ruleObj.agentType === 'string'
                ? ruleObj.agentType
                : undefined,
            ),
            campaignId:
              typeof ruleObj.campaignId === 'string'
                ? ruleObj.campaignId
                : undefined,
          },
        };
      }
    }
  }

  return { matched: false };
}

/**
 * Resuelve el agente destino (`intent` vs `rag`) y campaña para una llamada entrante
 * siguiendo orden de precedencia determinístico:
 * 1. Cabecera SIP (`X-Agent-Type` / `X-Synerjoy-Agent-Type`)
 * 2. Override explícito del dispatch/request
 * 3. Regla configurada por DID en `tenant.settings.inboundDids`
 * 4. `tenant.settings.defaultAgentType`
 * 5. Fallback seguro: `intent`
 */
export function resolveInboundRouting(params: {
  headerAgentType?: AgentKind;
  requestAgentType?: AgentKind;
  didRule?: TenantInboundDidRule;
  tenantDefaultAgentType?: AgentKind;
  headerCampaignId?: string;
  contactCampaignId?: string;
}): InboundRoutingDecision {
  const campaignId =
    params.headerCampaignId ??
    params.didRule?.campaignId ??
    params.contactCampaignId;

  if (params.headerAgentType) {
    return {
      agentType: params.headerAgentType,
      campaignId,
      routingReason: 'sip_header',
    };
  }

  if (params.requestAgentType) {
    return {
      agentType: params.requestAgentType,
      campaignId,
      routingReason: 'dispatch_override',
    };
  }

  if (params.didRule?.agentType) {
    return {
      agentType: params.didRule.agentType,
      campaignId,
      routingReason: 'did_rule',
    };
  }

  if (params.tenantDefaultAgentType) {
    return {
      agentType: params.tenantDefaultAgentType,
      campaignId,
      routingReason: 'tenant_default',
    };
  }

  return {
    agentType: 'intent',
    campaignId,
    routingReason: 'platform_default',
  };
}
