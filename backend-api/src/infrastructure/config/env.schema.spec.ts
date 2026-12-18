import { validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('applies safe defaults when optional variables are omitted', () => {
    const config = validateEnv({});

    expect(config).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      LOG_LEVEL: 'info',
      DATABASE_URL: 'postgres://synerjoy:synerjoy_dev@localhost:5432/synerjoy',
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: '',
      REDIS_KEY_PREFIX: 'synerjoy',
      BULLMQ_PREFIX: 'synerjoy:bullmq',
      BULLMQ_DEFAULT_ATTEMPTS: 3,
      BULLMQ_DEFAULT_BACKOFF_MS: 5000,
      CALL_MAX_CONCURRENCY_DEFAULT: 4,
      CONCURRENCY_MODE: 'dynamic',
      INBOUND_PRIORITY_DEFAULT: true,
      INBOUND_RESERVED_SLOTS: 0,
      OUTBOUND_MAX_CPS_DEFAULT: 1,
      LAW2300_ENABLED_DEFAULT: true,
      CALL_RETRY_DELAY_MS: 1800000,
      CALL_STATE_TTL_SECONDS: 3600,
      INTERNAL_SERVICE_SECRET: 'synerjoy-dev-internal-secret-change-me',
      TELEPHONY_PROVIDER: 'mock',
      LIVEKIT_URL: '',
      LIVEKIT_API_KEY: '',
      LIVEKIT_API_SECRET: '',
      LIVEKIT_SIP_OUTBOUND_TRUNK_ID: '',
      LIVEKIT_SIP_INBOUND_TRUNK_ID: '',
      LIVEKIT_SIP_INBOUND_ROOM_PREFIX: 'inbound-',
      LIVEKIT_AGENT_NAME: 'synerjoy-cobranza-agent',
      LIVEKIT_AGENT_NAME_RAG: 'synerjoy-voicebot-rag',
      DEFAULT_INBOUND_TENANT_SLUG: 'synerjoy-demo',
    });
  });

  it('requires LiveKit credentials when TELEPHONY_PROVIDER=livekit', () => {
    expect(() =>
      validateEnv({
        TELEPHONY_PROVIDER: 'livekit',
      }),
    ).toThrow('LIVEKIT_URL is required when TELEPHONY_PROVIDER=livekit');

    const config = validateEnv({
      TELEPHONY_PROVIDER: 'livekit',
      LIVEKIT_URL: 'wss://demo.livekit.cloud',
      LIVEKIT_API_KEY: 'APIkey',
      LIVEKIT_API_SECRET: 'secret',
      LIVEKIT_SIP_OUTBOUND_TRUNK_ID: 'ST_123456',
    });

    expect(config.TELEPHONY_PROVIDER).toBe('livekit');
    expect(config.LIVEKIT_AGENT_NAME).toBe('synerjoy-cobranza-agent');
  });

  it('coerces numeric environment strings into numbers', () => {
    const config = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      REDIS_PORT: '6380',
      BULLMQ_DEFAULT_ATTEMPTS: '5',
      BULLMQ_DEFAULT_BACKOFF_MS: '10000',
      CALL_MAX_CONCURRENCY_DEFAULT: '12',
      CALL_STATE_TTL_SECONDS: '7200',
    });

    expect(config.NODE_ENV).toBe('production');
    expect(config.PORT).toBe(4000);
    expect(config.REDIS_PORT).toBe(6380);
    expect(config.BULLMQ_DEFAULT_ATTEMPTS).toBe(5);
    expect(config.BULLMQ_DEFAULT_BACKOFF_MS).toBe(10000);
    expect(config.CALL_MAX_CONCURRENCY_DEFAULT).toBe(12);
    expect(config.CALL_STATE_TTL_SECONDS).toBe(7200);
  });

  it('throws a descriptive error on invalid values', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'staging',
        PORT: '-1',
        CALL_MAX_CONCURRENCY_DEFAULT: '0',
      }),
    ).toThrow('Invalid environment configuration');
  });
});
