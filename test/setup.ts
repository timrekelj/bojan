// Test environment. Imported first by test/helpers.ts so it runs before any app module reads
// src/config.ts. Values are dummies and always override the real environment: tests never read
// `.env` and never talk to Discord, GitHub, Dokploy or OpenCode.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dummy: Record<string, string> = {
  DISCORD_TOKEN: 't',
  CLIENT_ID: 'c',
  CLIENT_SECRET: 's',
  GUILD_ID: 'gd',
  DASHBOARD_URL: 'http://localhost:3000',
  SESSION_SECRET: 'x',
  DATABASE_PATH: join(tmpdir(), 'bojan-test-config', 'unused.db'),
};
for (const [key, value] of Object.entries(dummy)) process.env[key] = value;

// Optional integrations stay off, whatever the developer's shell has set.
for (const key of ['ADMIN_ROLE_ID', 'FREESTUFF_PUBLIC_KEY', 'OPENCODE_URL', 'OPENCODE_PASSWORD', 'DOKPLOY_URL', 'DOKPLOY_API_KEY', 'DOKPLOY_COMPOSE_ID', 'GH_TOKEN', 'REPO_URL']) {
  delete process.env[key];
}

// Network guard: a test that needs HTTP must stub fetch itself (see the dashboard route tests).
globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
  throw new Error(`Network access is disabled in tests: ${String(input)}`);
}) as typeof fetch;
