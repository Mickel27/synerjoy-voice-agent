import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/infrastructure/persistence/schema/index.ts',
  out: './src/infrastructure/persistence/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      'postgres://synerjoy:synerjoy_dev@localhost:5432/synerjoy',
  },
  strict: true,
  verbose: true,
});
