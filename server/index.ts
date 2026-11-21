import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app';

// minimal .env loader (no extra dependency)
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const here = dirname(fileURLToPath(import.meta.url));
// dist/server.js -> dist/client ; server/index.ts (dev) -> dist/client if it was built
const staticDir = process.env.STATIC_DIR
  ? resolve(process.env.STATIC_DIR)
  : [resolve(here, 'client'), resolve(here, '../dist/client')].find((d) => existsSync(d)) ?? null;

const server = createGameServer({
  port: Number(process.env.PORT) || 8080,
  host: process.env.HOST || '0.0.0.0',
  staticDir,
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  manager: {
    maxRooms: Number(process.env.MAX_ROOMS) || 200,
    room: {
      ...(process.env.SCORE_LIMIT ? { scoreLimit: Number(process.env.SCORE_LIMIT) } : {}),
      ...(process.env.TIME_LIMIT ? { timeLimit: Number(process.env.TIME_LIMIT) } : {}),
    },
  },
});

server.listen().then((port) => {
  console.log(`[aegis] game server listening on :${port}${staticDir ? ` (serving ${staticDir})` : ' (API only)'}`);
});

const shutdown = () => { console.log('[aegis] shutting down'); server.close().then(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
