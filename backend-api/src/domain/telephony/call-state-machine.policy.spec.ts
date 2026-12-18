import {
  appendCallTransition,
  evaluateCallStateTransition,
  isTerminalCallStatus,
} from './call-state-machine.policy';

describe('call-state-machine.policy', () => {
  it('identifies terminal vs non-terminal statuses', () => {
    expect(isTerminalCallStatus('queued')).toBe(false);
    expect(isTerminalCallStatus('deferred')).toBe(false);
    expect(isTerminalCallStatus('dialing')).toBe(false);
    expect(isTerminalCallStatus('in_progress')).toBe(false);

    expect(isTerminalCallStatus('completed')).toBe(true);
    expect(isTerminalCallStatus('voicemail')).toBe(true);
    expect(isTerminalCallStatus('no_answer')).toBe(true);
    expect(isTerminalCallStatus('busy')).toBe(true);
    expect(isTerminalCallStatus('failed')).toBe(true);
    expect(isTerminalCallStatus('blocked')).toBe(true);
  });

  it('allows normal forward call lifecycle transitions', () => {
    expect(
      evaluateCallStateTransition('queued', 'dialing', 'dialer').allowed,
    ).toBe(true);
    expect(
      evaluateCallStateTransition('dialing', 'in_progress', 'webhook').allowed,
    ).toBe(true);
    expect(
      evaluateCallStateTransition('in_progress', 'voicemail', 'voicebot_report')
        .allowed,
    ).toBe(true);
    expect(
      evaluateCallStateTransition('queued', 'deferred', 'dialer').allowed,
    ).toBe(true);
    expect(
      evaluateCallStateTransition('deferred', 'dialing', 'dialer').allowed,
    ).toBe(true);
  });

  it('prevents late webhooks or post-call workers from overwriting specific terminal outcomes', () => {
    const webhookAfterAmd = evaluateCallStateTransition(
      'voicemail',
      'completed',
      'webhook',
    );
    expect(webhookAfterAmd.allowed).toBe(false);
    expect(webhookAfterAmd.reason).toContain('terminal_state_locked');

    const postCallAfterNoAnswer = evaluateCallStateTransition(
      'no_answer',
      'completed',
      'post_call_worker',
    );
    expect(postCallAfterNoAnswer.allowed).toBe(false);

    const lateJoinAfterBusy = evaluateCallStateTransition(
      'busy',
      'in_progress',
      'webhook',
    );
    expect(lateJoinAfterBusy.allowed).toBe(false);
  });

  it('allows authoritative voicebot_report to refine generic completed into specific terminal outcome', () => {
    const refined = evaluateCallStateTransition(
      'completed',
      'voicemail',
      'voicebot_report',
    );
    expect(refined.allowed).toBe(true);
    expect(refined.refinedTerminal).toBe(true);

    // Webhook still cannot overwrite completed -> voicemail
    expect(
      evaluateCallStateTransition('completed', 'voicemail', 'webhook').allowed,
    ).toBe(false);
  });

  it('appends transitions without consecutive duplicates and caps history length', () => {
    const t1 = {
      from: 'queued' as const,
      to: 'dialing' as const,
      at: '2026-12-17T15:00:00.000Z',
      source: 'dialer' as const,
    };
    const once = appendCallTransition([], t1);
    const dedup = appendCallTransition(once, {
      ...t1,
      at: '2026-12-17T15:00:01.000Z',
    });
    expect(dedup).toHaveLength(1);

    let history = dedup;
    for (let i = 0; i < 25; i++) {
      history = appendCallTransition(
        history,
        {
          from: 'dialing',
          to: 'in_progress',
          at: `2026-12-17T15:00:${String(i).padStart(2, '0')}.000Z`,
          reason: `step-${i}`,
        },
        10,
      );
    }
    expect(history).toHaveLength(10);
    expect(history[9].reason).toBe('step-24');
  });
});
