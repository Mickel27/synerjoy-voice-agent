import {
  classifySipHangupCause,
  evaluateCallRetryPolicy,
} from './call-retry.policy';

describe('call-retry.policy', () => {
  const thursdayMorningUtc = new Date('2026-12-17T15:00:00.000Z'); // 10:00 COT (inside Ley 2300)
  const thursdayLateNightUtc = new Date('2026-12-18T01:30:00.000Z'); // 20:30 COT (outside Ley 2300)

  describe('classifySipHangupCause', () => {
    it('classifies SIP numeric codes into busy, no_answer, transient and permanent categories', () => {
      expect(classifySipHangupCause('486 Busy Here')).toEqual({
        code: 486,
        category: 'busy',
      });
      expect(classifySipHangupCause('SIP 480 Temporarily Unavailable')).toEqual(
        {
          code: 480,
          category: 'no_answer',
        },
      );
      expect(classifySipHangupCause('503 Service Unavailable')).toEqual({
        code: 503,
        category: 'transient_failure',
      });
      expect(classifySipHangupCause('603 Decline')).toEqual({
        code: 603,
        category: 'permanent_failure',
      });
      expect(classifySipHangupCause('404 Not Found')).toEqual({
        code: 404,
        category: 'permanent_failure',
      });
    });

    it('falls back to text classification when no SIP code is present', () => {
      expect(classifySipHangupCause('user_busy')).toEqual({ category: 'busy' });
      expect(classifySipHangupCause('ring_timeout')).toEqual({
        category: 'no_answer',
      });
      expect(classifySipHangupCause('unallocated number')).toEqual({
        category: 'permanent_failure',
      });
    });
  });

  describe('evaluateCallRetryPolicy', () => {
    it('schedules voicemail AMD retry with exponential backoff across attempts', () => {
      const attempt1 = evaluateCallRetryPolicy({
        direction: 'outbound',
        status: 'voicemail',
        amdResult: 'machine',
        destinationE164: '+573001234567',
        attemptsCount: 1,
        maxAttempts: 3,
        baseRetryDelayMs: 30 * 60 * 1000,
        enforceLaw2300: true,
        now: thursdayMorningUtc,
      });

      expect(attempt1.shouldRetry).toBe(true);
      expect(attempt1.reason).toBe('voicemail_amd');
      expect(attempt1.nextAttempt).toBe(2);
      expect(attempt1.backoffMultiplier).toBe(1);
      expect(attempt1.delayMs).toBe(30 * 60 * 1000);
      expect(attempt1.adjustedForLaw2300).toBe(false);

      const attempt2 = evaluateCallRetryPolicy({
        direction: 'outbound',
        status: 'voicemail',
        amdResult: 'machine',
        destinationE164: '+573001234567',
        attemptsCount: 2,
        maxAttempts: 3,
        baseRetryDelayMs: 30 * 60 * 1000,
        enforceLaw2300: true,
        now: thursdayMorningUtc,
      });

      expect(attempt2.shouldRetry).toBe(true);
      expect(attempt2.nextAttempt).toBe(3);
      expect(attempt2.backoffMultiplier).toBe(2);
      expect(attempt2.delayMs).toBe(60 * 60 * 1000);
    });

    it('uses shorter delay (0.5x) for busy and transient SIP 503 failures', () => {
      const busyDecision = evaluateCallRetryPolicy({
        direction: 'outbound',
        status: 'busy',
        amdResult: 'unknown',
        sipHangupCause: '486 Busy Here',
        destinationE164: '+573001234567',
        attemptsCount: 1,
        maxAttempts: 3,
        baseRetryDelayMs: 30 * 60 * 1000,
        enforceLaw2300: true,
        now: thursdayMorningUtc,
      });

      expect(busyDecision.shouldRetry).toBe(true);
      expect(busyDecision.reason).toBe('busy');
      expect(busyDecision.delayMs).toBe(15 * 60 * 1000);

      const sip503Decision = evaluateCallRetryPolicy({
        direction: 'outbound',
        status: 'failed',
        amdResult: 'unknown',
        sipHangupCause: '503 Service Unavailable',
        destinationE164: '+573001234567',
        attemptsCount: 1,
        maxAttempts: 3,
        baseRetryDelayMs: 30 * 60 * 1000,
        enforceLaw2300: true,
        now: thursdayMorningUtc,
      });

      expect(sip503Decision.shouldRetry).toBe(true);
      expect(sip503Decision.reason).toBe('transient_sip_failure');
      expect(sip503Decision.delayMs).toBe(15 * 60 * 1000);
    });

    it('shifts retry to next legal Ley 2300 morning window when outside legal hours', () => {
      const decision = evaluateCallRetryPolicy({
        direction: 'outbound',
        status: 'no_answer',
        amdResult: 'unknown',
        destinationE164: '+573001234567',
        attemptsCount: 1,
        maxAttempts: 3,
        baseRetryDelayMs: 30 * 60 * 1000,
        enforceLaw2300: true,
        now: thursdayLateNightUtc,
      });

      expect(decision.shouldRetry).toBe(true);
      expect(decision.adjustedForLaw2300).toBe(true);
      // Friday 2026-12-18 07:00 COT == 2026-12-18T12:00:00.000Z
      expect(decision.nextRetryAt?.toISOString()).toBe(
        '2026-12-18T12:00:00.000Z',
      );
    });

    it('does not retry permanent SIP failures, DNC contacts, inbound calls, or exhausted attempts', () => {
      expect(
        evaluateCallRetryPolicy({
          direction: 'outbound',
          status: 'failed',
          amdResult: 'unknown',
          sipHangupCause: '404 Not Found',
          destinationE164: '+573001234567',
          attemptsCount: 1,
          maxAttempts: 3,
          baseRetryDelayMs: 60_000,
          now: thursdayMorningUtc,
        }),
      ).toMatchObject({
        shouldRetry: false,
        reason: 'permanent_sip_failure',
      });

      expect(
        evaluateCallRetryPolicy({
          direction: 'outbound',
          status: 'voicemail',
          amdResult: 'machine',
          contactIsDnc: true,
          destinationE164: '+573001234567',
          attemptsCount: 1,
          maxAttempts: 3,
          baseRetryDelayMs: 60_000,
          now: thursdayMorningUtc,
        }),
      ).toMatchObject({
        shouldRetry: false,
        reason: 'contact_dnc',
      });

      expect(
        evaluateCallRetryPolicy({
          direction: 'inbound',
          status: 'no_answer',
          amdResult: 'unknown',
          destinationE164: '+573001234567',
          attemptsCount: 1,
          maxAttempts: 3,
          baseRetryDelayMs: 60_000,
          now: thursdayMorningUtc,
        }),
      ).toMatchObject({
        shouldRetry: false,
        reason: 'inbound_not_retryable',
      });

      expect(
        evaluateCallRetryPolicy({
          direction: 'outbound',
          status: 'voicemail',
          amdResult: 'machine',
          destinationE164: '+573001234567',
          attemptsCount: 3,
          maxAttempts: 3,
          baseRetryDelayMs: 60_000,
          now: thursdayMorningUtc,
        }),
      ).toMatchObject({
        shouldRetry: false,
        reason: 'max_attempts_reached',
      });
    });
  });
});
