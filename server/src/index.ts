/**
 * Drishti-Vani inspection proxy. Keeps GEMINI_API_KEY off the client.
 *
 *   GEMINI_API_KEY=... npm run dev:server     # http://localhost:8787
 *
 * Runs directly on Node >= 22.18 / 24 (built-in TypeScript type stripping); no build step
 * and no runtime dependencies.
 */
import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const server = createServer(createApp(config));
// Slow-loris guard: a phone uploading ~100 KB never needs this long.
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;

server.listen(config.port, config.host, () => {
  console.log(
    `[drishti-proxy] listening on http://${config.host}:${config.port} ` +
      `model=${config.model} key=${config.apiKey ? 'set' : 'MISSING (503 on /api/inspect)'} ` +
      `origins=${config.allowedOrigins.join(',') || '(same-origin only)'}`,
  );
});

const shutdown = (): void => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
