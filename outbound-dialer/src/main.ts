import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import pino from 'pino';
import { ProcessOutboundCallUseCase } from './application/process-outbound-call.use-case';
import { validateDialerEnv } from './config/env.schema';
import { OutboundCallJobPayload } from './domain/ports';
import { BackendComplianceClient } from './infrastructure/backend-compliance.client';
import { startDialerHealthServer } from './infrastructure/health-server';
import { DialerMetrics } from './infrastructure/metrics';
import {
  DialerRedisKeyBuilder,
  RedisCallStateStore,
  RedisConcurrencyLimiter,
  RedisCpsRateLimiter,
} from './infrastructure/redis-client';
import {
  LiveKitSipDialerAdapter,
  MockTelephonyDialerAdapter,
} from './infrastructure/telephony.adapter';

const QUEUE_OUTBOUND_CALLS = 'outbound-calls';
const JOB_DISPATCH_OUTBOUND_CALL = 'dispatch-outbound-call';

async function bootstrap(): Promise<void> {
  const env = validateDialerEnv(process.env);
  const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'outbound-dialer' },
  });

  const redisConnectionOptions = {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null,
  };

  const redis = new Redis(redisConnectionOptions);
  const keyBuilder = new DialerRedisKeyBuilder(env.REDIS_KEY_PREFIX);
  const concurrencyLimiter = new RedisConcurrencyLimiter(redis, keyBuilder);
  const rateLimiter = new RedisCpsRateLimiter(redis, keyBuilder);
  const callStateStore = new RedisCallStateStore(
    redis,
    keyBuilder,
    env.CALL_STATE_TTL_SECONDS,
  );
  const complianceClient = new BackendComplianceClient(
    env.BACKEND_API_URL,
    env.INTERNAL_SERVICE_SECRET,
  );

  const intentAgentName =
    env.LIVEKIT_AGENT_NAME_INTENT || env.LIVEKIT_AGENT_NAME;
  const telephony =
    env.TELEPHONY_PROVIDER === 'livekit'
      ? LiveKitSipDialerAdapter.fromCredentials({
          livekitUrl: env.LIVEKIT_URL,
          apiKey: env.LIVEKIT_API_KEY,
          apiSecret: env.LIVEKIT_API_SECRET,
          sipOutboundTrunkId: env.LIVEKIT_SIP_OUTBOUND_TRUNK_ID,
          intentAgentName,
          ragAgentName: env.LIVEKIT_AGENT_NAME_RAG,
        })
      : new MockTelephonyDialerAdapter();

  const outboundQueue = new Queue<OutboundCallJobPayload>(QUEUE_OUTBOUND_CALLS, {
    prefix: env.BULLMQ_PREFIX,
    connection: redisConnectionOptions,
  });

  const metrics = new DialerMetrics(true);
  const useCase = new ProcessOutboundCallUseCase(
    complianceClient,
    rateLimiter,
    concurrencyLimiter,
    callStateStore,
    telephony,
    {
      scheduleDeferredCall: async (payload, nextAllowedAt) => {
        const delayMs = Math.max(1_000, nextAllowedAt.getTime() - Date.now());
        const jobId = `outbound-${payload.callId}-deferred-${nextAllowedAt.getTime()}`;
        const job = await outboundQueue.add(
          JOB_DISPATCH_OUTBOUND_CALL,
          payload,
          { jobId, delay: delayMs },
        );
        return { jobId: job.id ?? jobId, delayMs };
      },
    },
    metrics,
    {
      maxConcurrency: env.CALL_MAX_CONCURRENCY_DEFAULT,
      concurrencyMode: env.CONCURRENCY_MODE,
      inboundPriority: env.INBOUND_PRIORITY_DEFAULT,
      inboundReservedSlots: env.INBOUND_RESERVED_SLOTS,
      maxCallsPerSecond: env.OUTBOUND_MAX_CPS_DEFAULT,
      enforceLaw2300: env.LAW2300_ENABLED_DEFAULT,
      telephonyProvider: env.TELEPHONY_PROVIDER,
    },
    {
      info: (msg, obj) => logger.info(obj ?? {}, msg),
      warn: (msg, obj) => logger.warn(obj ?? {}, msg),
      error: (msg, obj) => logger.error(obj ?? {}, msg),
    },
  );

  const worker = new Worker<OutboundCallJobPayload>(
    QUEUE_OUTBOUND_CALLS,
    async (job) => useCase.execute(job.data, job.attemptsMade),
    {
      prefix: env.BULLMQ_PREFIX,
      connection: redisConnectionOptions,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  worker.on('failed', (job, err) => {
    logger.warn(
      {
        jobId: job?.id,
        callId: job?.data?.callId,
        attemptsMade: job?.attemptsMade,
        err: err.message,
      },
      'Outbound dialer job failed',
    );
  });

  const healthServer = startDialerHealthServer(
    env.DIALER_HEALTH_PORT,
    redis,
    metrics,
  );

  logger.info(
    {
      healthPort: env.DIALER_HEALTH_PORT,
      telephonyProvider: env.TELEPHONY_PROVIDER,
      concurrencyMode: env.CONCURRENCY_MODE,
      maxConcurrency: env.CALL_MAX_CONCURRENCY_DEFAULT,
      law2300Enabled: env.LAW2300_ENABLED_DEFAULT,
    },
    'Synerjoy Outbound Dialer worker started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down outbound-dialer gracefully');
    healthServer.close();
    await worker.close();
    await outboundQueue.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Fatal outbound-dialer startup error:', err);
  process.exit(1);
});
