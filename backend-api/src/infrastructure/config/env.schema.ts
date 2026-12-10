import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .default('postgres://synerjoy:synerjoy_dev@localhost:5432/synerjoy'),
  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  REDIS_KEY_PREFIX: z.string().min(1).default('synerjoy'),
  BULLMQ_PREFIX: z.string().min(1).default('synerjoy:bullmq'),
  BULLMQ_DEFAULT_ATTEMPTS: z.coerce.number().int().positive().default(3),
  BULLMQ_DEFAULT_BACKOFF_MS: z.coerce.number().int().positive().default(5000),
  CALL_MAX_CONCURRENCY_DEFAULT: z.coerce.number().int().positive().default(5),
  CALL_STATE_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  TELEPHONY_PROVIDER: z.enum(['mock', 'livekit']).default('mock'),
  LIVEKIT_URL: z.string().optional().default(''),
  LIVEKIT_API_KEY: z.string().optional().default(''),
  LIVEKIT_API_SECRET: z.string().optional().default(''),
  LIVEKIT_SIP_OUTBOUND_TRUNK_ID: z.string().optional().default(''),
  LIVEKIT_AGENT_NAME: z.string().min(1).default('synerjoy-cobranza-agent'),
}).superRefine((data, ctx) => {
  if (data.TELEPHONY_PROVIDER === 'livekit') {
    const requiredFields: Array<keyof typeof data> = [
      'LIVEKIT_URL',
      'LIVEKIT_API_KEY',
      'LIVEKIT_API_SECRET',
      'LIVEKIT_SIP_OUTBOUND_TRUNK_ID',
    ];
    for (const field of requiredFields) {
      if (!data[field]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} is required when TELEPHONY_PROVIDER=livekit`,
        });
      }
    }
  }
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}
