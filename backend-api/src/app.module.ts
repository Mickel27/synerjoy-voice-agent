import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { RedisModule } from './infrastructure/cache/redis.module';
import { EnvConfig, validateEnv } from './infrastructure/config/env.schema';
import { HealthModule } from './infrastructure/http/health.module';
import { DatabaseModule } from './infrastructure/persistence/database.module';
import { QueuesModule } from './infrastructure/queues/queues.module';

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
    DatabaseModule,
    RedisModule,
    QueuesModule,
    HealthModule,
  ],
})
export class AppModule {}
