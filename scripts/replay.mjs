#!/usr/bin/env node
// Offline hazard-engine replay: `npm run replay` scores the built-in synthetic clips;
// `npm run replay -- logs/a.json logs/b.json` scores recorded detection logs (format in
// src/engine/safety/replay.ts). Exits 1 if recall < 95 % or > 0.1 false alarms / min
// (the Part 3 P0 exit test). Loads the TypeScript through Vite, so no build step is needed.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});
let exitCode = 0;
try {
  const replay = await server.ssrLoadModule('/src/engine/safety/replay.ts');
  const files = process.argv.slice(2);
  let logs;
  if (files.length === 0) {
    const fixtures = await server.ssrLoadModule('/src/engine/safety/replayFixtures.ts');
    logs = fixtures.syntheticReplayLogs();
  } else {
    logs = await Promise.all(
      files.map(async (file) => {
        const log = replay.parseReplayLog(JSON.parse(await readFile(resolve(file), 'utf8')));
        log.name ??= file;
        return log;
      }),
    );
  }
  const summary = replay.summarizeReplays(logs.map((log) => replay.runReplay(log)));
  console.log(replay.formatReplaySummary(summary));
  const recallOk = summary.recall === null || summary.recall >= 0.95;
  if (!recallOk || summary.falseAlarmsPerMin > 0.1) exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  exitCode = 2;
} finally {
  await server.close();
}
process.exit(exitCode);
