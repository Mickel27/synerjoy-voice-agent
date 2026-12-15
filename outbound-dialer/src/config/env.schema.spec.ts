import { validateDialerEnv } from './env.schema';

describe('dialerEnvSchema', () => {
  it('parses defaults cleanly with 4 concurrent slots and Ley 2300 enabled', () => {
    const env = validateDialerEnv({});
    expect(env.CALL_MAX_CONCURRENCY_DEFAULT).toBe(4);
    expect(env.CONCURRENCY_MODE).toBe('dynamic');
    expect(env.LAW2300_ENABLED_DEFAULT).toBe(true);
    expect(env.OUTBOUND_MAX_CPS_DEFAULT).toBe(1);
    expect(env.TELEPHONY_PROVIDER).toBe('mock');
  });

  it('parses string boolean flags accurately including "false"', () => {
    const env = validateDialerEnv({
      LAW2300_ENABLED_DEFAULT: 'false',
      INBOUND_PRIORITY_DEFAULT: 'false',
      CONCURRENCY_MODE: 'fixed_2_2',
    });
    expect(env.LAW2300_ENABLED_DEFAULT).toBe(false);
    expect(env.INBOUND_PRIORITY_DEFAULT).toBe(false);
    expect(env.CONCURRENCY_MODE).toBe('fixed_2_2');
  });

  it('requires LiveKit credentials when TELEPHONY_PROVIDER=livekit', () => {
    expect(() =>
      validateDialerEnv({ TELEPHONY_PROVIDER: 'livekit' }),
    ).toThrow(/LIVEKIT_URL/);
  });
});
