import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthorizeDialerCallUseCase } from '../../application/internal/authorize-dialer-call.use-case';
import { RecordCallReportUseCase } from '../../application/internal/record-call-report.use-case';
import { ResolveInboundCallUseCase } from '../../application/internal/resolve-inbound-call.use-case';
import { CallQueuePort } from '../../domain/ports/call-queue.port';
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import {
  CALL_STATE_STORE_PORT,
  CONCURRENCY_LIMITER_PORT,
} from '../cache/redis.tokens';
import { EnvConfig } from '../config/env.schema';
import { MetricsService } from '../observability/metrics.service';
import { CALL_REPORT_REPOSITORY_PORT } from '../persistence/database.tokens';
import { CALL_QUEUE_PORT } from '../queues/queues.constants';
import { QueuesModule } from '../queues/queues.module';
import { InternalHmacGuard } from './internal-hmac.guard';
import { InternalController } from './internal.controller';

@Module({
  imports: [QueuesModule],
  controllers: [InternalController],
  providers: [
    InternalHmacGuard,
    {
      provide: ResolveInboundCallUseCase,
      inject: [
        CALL_REPORT_REPOSITORY_PORT,
        CALL_STATE_STORE_PORT,
        CONCURRENCY_LIMITER_PORT,
        ConfigService,
        MetricsService,
      ],
      useFactory: (
        repository: CallReportRepositoryPort,
        callStateStore: CallStateStorePort,
        concurrencyLimiter: ConcurrencyLimiterPort,
        config: ConfigService<EnvConfig, true>,
        metrics: MetricsService,
      ) =>
        new ResolveInboundCallUseCase(
          repository,
          callStateStore,
          concurrencyLimiter,
          {
            maxConcurrency: config.get('CALL_MAX_CONCURRENCY_DEFAULT', {
              infer: true,
            }),
            concurrencyMode: config.get('CONCURRENCY_MODE', { infer: true }),
            inboundPriority: config.get('INBOUND_PRIORITY_DEFAULT', {
              infer: true,
            }),
            inboundReservedSlots: config.get('INBOUND_RESERVED_SLOTS', {
              infer: true,
            }),
            callStateTtlSeconds: config.get('CALL_STATE_TTL_SECONDS', {
              infer: true,
            }),
            defaultTenantSlug: config.get('DEFAULT_INBOUND_TENANT_SLUG', {
              infer: true,
            }),
            intentAgentName: config.get('LIVEKIT_AGENT_NAME', { infer: true }),
            ragAgentName: config.get('LIVEKIT_AGENT_NAME_RAG', { infer: true }),
          },
          metrics,
        ),
    },
    {
      provide: AuthorizeDialerCallUseCase,
      inject: [CALL_REPORT_REPOSITORY_PORT, ConfigService],
      useFactory: (
        repository: CallReportRepositoryPort,
        config: ConfigService<EnvConfig, true>,
      ) =>
        new AuthorizeDialerCallUseCase(repository, {
          maxConcurrency: config.get('CALL_MAX_CONCURRENCY_DEFAULT', {
            infer: true,
          }),
          concurrencyMode: config.get('CONCURRENCY_MODE', { infer: true }),
          inboundPriority: config.get('INBOUND_PRIORITY_DEFAULT', {
            infer: true,
          }),
          enforceLaw2300: config.get('LAW2300_ENABLED_DEFAULT', {
            infer: true,
          }),
          maxCallsPerSecond: config.get('OUTBOUND_MAX_CPS_DEFAULT', {
            infer: true,
          }),
          maxAttemptsPerContact: 3,
        }),
    },
    {
      provide: RecordCallReportUseCase,
      inject: [
        CALL_REPORT_REPOSITORY_PORT,
        CALL_STATE_STORE_PORT,
        CONCURRENCY_LIMITER_PORT,
        CALL_QUEUE_PORT,
        ConfigService,
        MetricsService,
      ],
      useFactory: (
        repository: CallReportRepositoryPort,
        callStateStore: CallStateStorePort,
        concurrencyLimiter: ConcurrencyLimiterPort,
        callQueue: CallQueuePort,
        config: ConfigService<EnvConfig, true>,
        metrics: MetricsService,
      ) =>
        new RecordCallReportUseCase(
          repository,
          callStateStore,
          concurrencyLimiter,
          callQueue,
          config.get('CALL_RETRY_DELAY_MS', { infer: true }),
          () => new Date(),
          metrics,
        ),
    },
  ],
})
export class InternalModule {}
