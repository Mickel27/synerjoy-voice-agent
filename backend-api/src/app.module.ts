import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { RedisModule } from './infrastructure/cache/redis.module';
import { EnvConfig, validateEnv } from './infrastructure/config/env.schema';
import { CallsModule } from './infrastructure/http/calls.module';
import { HealthModule } from './infrastructure/http/health.module';
import { InternalModule } from './infrastructure/internal/internal.module';
import { ObservabilityModule } from './infrastructure/observability/observability.module';
import { DatabaseModule } from './infrastructure/persistence/database.module';
import { QueuesModule } from './infrastructure/queues/queues.module';
import { LiveKitWebhookModule } from './infrastructure/telephony/livekit-webhook.module';
import { TelephonyModule } from './infrastructure/telephony/telephony.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      envFilePath: ['.env', '../.env'],
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const isDev = config.get('NODE_ENV', { infer: true }) === 'development';
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL', { infer: true }),
            genReqId: (req: IncomingMessage, res: ServerResponse) => {
              const incoming =
                req.headers['x-correlation-id'] ?? req.headers['x-request-id'];
              const requestId =
                typeof incoming === 'string' && incoming.trim().length > 0
                  ? incoming.trim()
                  : randomUUID();
              res.setHeader('x-request-id', requestId);
              res.setHeader('x-correlation-id', requestId);
              return requestId;
            },
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.body.documentNumber',
                'req.body.cedula',
                'req.body.phone',
              ],
              censor: '[REDACTED]',
            },
            transport: isDev
              ? {
                  target: 'pino-pretty',
                  options: { singleLine: true, colorize: true },
                }
              : undefined,
          },
        };
      },
    }),
    ObservabilityModule,
    DatabaseModule,
    RedisModule,
    TelephonyModule,
    QueuesModule,
    LiveKitWebhookModule,
    InternalModule,
    CallsModule,
    HealthModule,
  ],
})
export class AppModule {}
