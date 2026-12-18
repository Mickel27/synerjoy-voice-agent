import { CallLiveStatus } from '../ports/call-state-store.port';

export type CallStateTransitionSource =
  | 'dispatch'
  | 'dialer'
  | 'inbound_resolve'
  | 'webhook'
  | 'voicebot_report'
  | 'post_call_worker'
  | 'retry_scheduler';

export interface CallStateTransition {
  from: CallLiveStatus | null;
  to: CallLiveStatus;
  at: string;
  source?: CallStateTransitionSource;
  reason?: string;
}

const TERMINAL_STATUSES: ReadonlySet<CallLiveStatus> = new Set<CallLiveStatus>(
  ['completed', 'voicemail', 'no_answer', 'busy', 'failed', 'blocked'],
);

const ALLOWED_TRANSITIONS: Record<CallLiveStatus, ReadonlySet<CallLiveStatus>> =
  {
    queued: new Set<CallLiveStatus>([
      'deferred',
      'blocked',
      'dialing',
      'in_progress',
      'completed',
      'voicemail',
      'no_answer',
      'busy',
      'failed',
    ]),
    deferred: new Set<CallLiveStatus>([
      'queued',
      'dialing',
      'blocked',
      'failed',
    ]),
    dialing: new Set<CallLiveStatus>([
      'in_progress',
      'completed',
      'voicemail',
      'no_answer',
      'busy',
      'failed',
    ]),
    in_progress: new Set<CallLiveStatus>([
      'completed',
      'voicemail',
      'no_answer',
      'busy',
      'failed',
    ]),
    completed: new Set<CallLiveStatus>([]),
    voicemail: new Set<CallLiveStatus>([]),
    no_answer: new Set<CallLiveStatus>([]),
    busy: new Set<CallLiveStatus>([]),
    failed: new Set<CallLiveStatus>([]),
    blocked: new Set<CallLiveStatus>([]),
  };

const SPECIFIC_TERMINAL_OUTCOMES: ReadonlySet<CallLiveStatus> =
  new Set<CallLiveStatus>(['voicemail', 'no_answer', 'busy', 'failed']);

export function isTerminalCallStatus(status: CallLiveStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export interface TransitionDecision {
  allowed: boolean;
  reason: string;
  refinedTerminal?: boolean;
}

/**
 * Evalúa si una transición de estado en vivo de una llamada es válida.
 *
 * Protege contra condiciones de carrera comunes en telefonía SIP/LiveKit:
 * - Un webhook tardío (`participant_left`, `room_finished`, `participant_joined`)
 *   o el worker post-llamada nunca puede sobrescribir un estado terminal específico
 *   (`voicemail`, `no_answer`, `busy`, `failed`, `blocked`) a `completed` o `in_progress`.
 * - Un reporte autoritativo del VoiceBot (`voicebot_report`) SÍ puede refinar un
 *   `completed` genérico (escrito por un webhook `room_finished` que llegó milisegundos
 *   antes del reporte HTTP) hacia su resultado real (`voicemail`, `no_answer`, `busy`, `failed`).
 */
export function evaluateCallStateTransition(
  from: CallLiveStatus,
  to: CallLiveStatus,
  source?: CallStateTransitionSource,
): TransitionDecision {
  if (from === to) {
    return { allowed: true, reason: 'idempotent_same_status' };
  }

  if (
    from === 'completed' &&
    source === 'voicebot_report' &&
    SPECIFIC_TERMINAL_OUTCOMES.has(to)
  ) {
    return {
      allowed: true,
      reason: 'voicebot_refined_terminal_outcome',
      refinedTerminal: true,
    };
  }

  if (isTerminalCallStatus(from)) {
    return {
      allowed: false,
      reason: `terminal_state_locked:${from}->${to}`,
    };
  }

  if (ALLOWED_TRANSITIONS[from].has(to)) {
    return { allowed: true, reason: 'valid_forward_transition' };
  }

  return {
    allowed: false,
    reason: `invalid_transition:${from}->${to}`,
  };
}

export function appendCallTransition(
  existing: CallStateTransition[] | undefined,
  entry: CallStateTransition,
  maxEntries = 20,
): CallStateTransition[] {
  const list = Array.isArray(existing) ? [...existing] : [];
  const last = list[list.length - 1];
  if (
    last &&
    last.from === entry.from &&
    last.to === entry.to &&
    last.source === entry.source &&
    last.reason === entry.reason
  ) {
    return list;
  }
  list.push(entry);
  if (list.length > maxEntries) {
    return list.slice(list.length - maxEntries);
  }
  return list;
}
