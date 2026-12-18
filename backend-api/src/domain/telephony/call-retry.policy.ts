import { getNextLaw2300WindowStart } from '../compliance/law2300.policy';
import {
  AmdResult,
  PersistedCallStatus,
} from '../ports/call-report.repository.port';

export type SipHangupCategory =
  | 'none'
  | 'busy'
  | 'no_answer'
  | 'transient_failure'
  | 'permanent_failure'
  | 'unknown';

export interface SipHangupClassification {
  code?: number;
  category: SipHangupCategory;
}

const BUSY_SIP_CODES = new Set([486, 600]);
const NO_ANSWER_SIP_CODES = new Set([408, 480, 487]);
const TRANSIENT_FAILURE_SIP_CODES = new Set([500, 502, 503, 504]);
const PERMANENT_FAILURE_SIP_CODES = new Set([
  400, 401, 403, 404, 410, 484, 603, 604, 606,
]);

export function classifySipHangupCause(
  sipHangupCause?: string | null,
): SipHangupClassification {
  if (!sipHangupCause || !sipHangupCause.trim()) {
    return { category: 'none' };
  }

  const trimmed = sipHangupCause.trim();
  const match = trimmed.match(/\b([456]\d{2})\b/);
  if (match) {
    const code = Number(match[1]);
    if (BUSY_SIP_CODES.has(code)) {
      return { code, category: 'busy' };
    }
    if (NO_ANSWER_SIP_CODES.has(code)) {
      return { code, category: 'no_answer' };
    }
    if (TRANSIENT_FAILURE_SIP_CODES.has(code)) {
      return { code, category: 'transient_failure' };
    }
    if (PERMANENT_FAILURE_SIP_CODES.has(code)) {
      return { code, category: 'permanent_failure' };
    }
    return { code, category: 'unknown' };
  }

  const normalized = trimmed.toLowerCase();
  if (normalized.includes('busy')) {
    return { category: 'busy' };
  }
  if (
    normalized.includes('no_answer') ||
    normalized.includes('no answer') ||
    normalized.includes('timeout') ||
    normalized.includes('temporarily unavailable')
  ) {
    return { category: 'no_answer' };
  }
  if (
    normalized.includes('service unavailable') ||
    normalized.includes('congestion') ||
    normalized.includes('gateway timeout')
  ) {
    return { category: 'transient_failure' };
  }
  if (
    normalized.includes('not found') ||
    normalized.includes('decline') ||
    normalized.includes('unallocated') ||
    normalized.includes('forbidden')
  ) {
    return { category: 'permanent_failure' };
  }

  return { category: 'unknown' };
}

export type RetryTrigger =
  | 'voicemail_amd'
  | 'busy'
  | 'no_answer'
  | 'transient_sip_failure';

export type RetrySkipReason =
  | 'inbound_not_retryable'
  | 'contact_dnc'
  | 'invalid_destination'
  | 'permanent_sip_failure'
  | 'non_retryable_outcome'
  | 'max_attempts_reached';

export interface CallRetryEvaluationInput {
  direction: 'outbound' | 'inbound';
  status: PersistedCallStatus;
  amdResult: AmdResult;
  sipHangupCause?: string | null;
  contactIsDnc?: boolean;
  destinationE164: string;
  attemptsCount: number;
  maxAttempts: number;
  baseRetryDelayMs: number;
  enforceLaw2300?: boolean;
  now: Date;
}

export interface CallRetryDecision {
  shouldRetry: boolean;
  reason: RetryTrigger | RetrySkipReason;
  sipCategory: SipHangupCategory;
  sipCode?: number;
  attemptsCount: number;
  maxAttempts: number;
  nextAttempt?: number;
  backoffMultiplier?: number;
  rawDelayMs?: number;
  delayMs?: number;
  nextRetryAt?: Date;
  adjustedForLaw2300?: boolean;
}

/**
 * Motor puro de reglas de reintento para telefonía saliente (Sprint 3):
 * - Diferencia entre AMD buzón de voz, línea ocupada (486/600), no contesta (408/480/487),
 *   fallos transitorios de troncal (500/502/503/504) y fallos permanentes (404/603/604).
 * - Aplica backoff exponencial acotado (1x -> 2x -> 4x) y multiplicador por causa
 *   (`busy` y `transient_sip_failure` reintentan a 0.5x del delay base).
 * - Respeta tope de intentos por campaña, lista DNC y ventanas legales Ley 2300 Colombia.
 */
export function evaluateCallRetryPolicy(
  input: CallRetryEvaluationInput,
): CallRetryDecision {
  const sip = classifySipHangupCause(input.sipHangupCause);
  const attemptsCount = Math.max(1, input.attemptsCount);
  const maxAttempts = Math.max(1, input.maxAttempts);

  if (input.direction !== 'outbound') {
    return {
      shouldRetry: false,
      reason: 'inbound_not_retryable',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  if (input.contactIsDnc) {
    return {
      shouldRetry: false,
      reason: 'contact_dnc',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  if (
    !input.destinationE164.startsWith('+57') ||
    input.destinationE164 === '+570000000000'
  ) {
    return {
      shouldRetry: false,
      reason: 'invalid_destination',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  if (sip.category === 'permanent_failure') {
    return {
      shouldRetry: false,
      reason: 'permanent_sip_failure',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  let trigger: RetryTrigger | null = null;
  let triggerMultiplier = 1;

  if (input.amdResult === 'machine' || input.status === 'voicemail') {
    trigger = 'voicemail_amd';
    triggerMultiplier = 1;
  } else if (input.status === 'busy' || sip.category === 'busy') {
    trigger = 'busy';
    triggerMultiplier = 0.5;
  } else if (input.status === 'no_answer' || sip.category === 'no_answer') {
    trigger = 'no_answer';
    triggerMultiplier = 1;
  } else if (
    input.status === 'failed' &&
    sip.category === 'transient_failure'
  ) {
    trigger = 'transient_sip_failure';
    triggerMultiplier = 0.5;
  }

  if (!trigger) {
    return {
      shouldRetry: false,
      reason: 'non_retryable_outcome',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  if (attemptsCount >= maxAttempts) {
    return {
      shouldRetry: false,
      reason: 'max_attempts_reached',
      sipCategory: sip.category,
      sipCode: sip.code,
      attemptsCount,
      maxAttempts,
    };
  }

  const backoffMultiplier = Math.min(4, Math.pow(2, attemptsCount - 1));
  const rawDelayMs = Math.max(
    1_000,
    Math.round(input.baseRetryDelayMs * triggerMultiplier * backoffMultiplier),
  );
  const rawRetryTime = new Date(input.now.getTime() + rawDelayMs);
  const nextRetryAt =
    input.enforceLaw2300 === false
      ? rawRetryTime
      : getNextLaw2300WindowStart(rawRetryTime);
  const delayMs = Math.max(1_000, nextRetryAt.getTime() - input.now.getTime());

  return {
    shouldRetry: true,
    reason: trigger,
    sipCategory: sip.category,
    sipCode: sip.code,
    attemptsCount,
    maxAttempts,
    nextAttempt: attemptsCount + 1,
    backoffMultiplier,
    rawDelayMs,
    delayMs,
    nextRetryAt,
    adjustedForLaw2300: nextRetryAt.getTime() !== rawRetryTime.getTime(),
  };
}
