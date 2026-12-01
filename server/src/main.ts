/**
 * GENESIS multiplayer server (Phase 8). `npm run server` — env: PORT (default 8787), DATA_DIR (default ./server-data),
 * WORLD (world id, default "default"), WORLD_NAME, MODE (shared | competitive | cooperative | persistent), SCENARIO
 * (default modern), SEED. Loads the world from DATA_DIR if it exists (save versioning + migrations via sim.deserialize),
 * else creates it. Saves on SIGINT / SIGTERM. See server.ts for the authority model.
 */
import { DEFAULT_PORT } from '../../src/net';
import type { MultiplayerMode } from '../../src/sim/types';
import { MULTIPLAYER_MODES } from '../../src/sim/data/multiplayer';
import { createGameServer } from './server';

export { hashToken } from './server';

const env = process.env;

async function main(): Promise<void> {
  const mode = (MULTIPLAYER_MODES.includes(env.MODE as MultiplayerMode) ? env.MODE : 'shared') as MultiplayerMode;
  const server = await createGameServer({
    port: env.PORT !== undefined && env.PORT !== '' ? Number(env.PORT) : DEFAULT_PORT,
    dataDir: env.DATA_DIR || 'server-data',
    worldId: (env.WORLD || 'default').toLowerCase(),
    worldName: env.WORLD_NAME || 'Genesis',
    mode,
    scenarioId: env.SCENARIO || 'modern',
    seed: env.SEED || 'genesis',
  });
  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    try {
      await server.close();
      console.log('[genesis-server] world saved; bye');
      process.exit(0);
    } catch (err) {
      console.error('[genesis-server] could not save the world:', err);
      process.exit(1);
    }
  };
  // Last line of defence: an unexpected error is logged and the world saved before the process exits (a restart
  // resumes it); a rejected promise is only logged.
  process.on('uncaughtException', (err) => {
    console.error('[genesis-server] unexpected error:', err);
    if (stopping) return;
    stopping = true;
    server.save().then(() => console.log('[genesis-server] world saved after the error'), (e) => console.error('[genesis-server] could not save the world:', e))
      .finally(() => process.exit(1));
  });
  process.on('unhandledRejection', (err) => console.error('[genesis-server] unhandled rejection:', err));
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[genesis-server] failed to start:', err);
  process.exit(1);
});
