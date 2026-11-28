import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { twitchConfig, rewardConfig, ports } from './config.js';
import { loadTokens } from './twitch/auth.js';
import { getSelf, createEventSubSubscription } from './twitch/helix.js';
import { EventSubClient } from './twitch/eventsub.js';
import { ensureReward } from './twitch/rewards.js';
import { processRedemption } from './redemption.js';
import { createOverlayServer } from './server.js';
import { log } from './log.js';

const REDEMPTION_ADD = 'channel.channel_points_custom_reward_redemption.add';
const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const { broadcasterId: envBroadcaster } = twitchConfig();

  // Resolve broadcaster id: env -> stored token -> /users
  const stored = loadTokens();
  let broadcasterId = envBroadcaster ?? stored?.broadcaster_id ?? null;
  if (!broadcasterId) {
    const self = await getSelf();
    broadcasterId = self?.id ?? null;
  }
  if (!broadcasterId) throw new Error('Could not determine broadcaster id. Run `npm run auth`.');

  // Create/reuse the "Open a Pack" custom reward owned by this app.
  const reward = await ensureReward(broadcasterId);
  log.info(`Using reward "${reward.title}" id=${reward.id} cost=${reward.cost ?? rewardConfig.cost}`);

  // Overlay server
  const overlay = createOverlayServer({
    port: ports.overlayPort,
    overlayDir: join(__dirname, '..', 'overlay'),
  });
  await overlay.listen();
  log.info(`Overlay: http://localhost:${ports.overlayPort}/overlay`);

  // EventSub over WebSocket
  const es = new EventSubClient({
    onNotification: async (payload) => {
      if (payload.subscription?.type !== REDEMPTION_ADD) return;
      const event = payload.event ?? {};
      if (reward.id && event.reward?.id !== reward.id) return; // only our reward
      await processRedemption(event, {
        broadcasterId,
        rewardId: reward.id,
        emit: overlay.broadcast,
      });
    },
    onRevocation: async (payload) => {
      log.warn('subscription revoked', JSON.stringify(payload.subscription ?? payload));
    },
  });

  const sessionId = await es.start();
  await createEventSubSubscription({
    type: REDEMPTION_ADD,
    version: '1',
    condition: { broadcaster_user_id: broadcasterId, reward_id: reward.id },
    sessionId,
  });

  log.info('Listening for channel-point redemptions. Press Ctrl+C to stop.');
}

main().catch((err) => {
  log.error(err.message ?? err);
  process.exit(1);
});
