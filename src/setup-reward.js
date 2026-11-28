import { twitchConfig } from './config.js';
import { loadTokens } from './twitch/auth.js';
import { getSelf } from './twitch/helix.js';
import { ensureReward } from './twitch/rewards.js';

// Create/reuse the custom channel-points reward for this channel. `npm run setup-reward`
async function main() {
  const { broadcasterId: envBroadcaster } = twitchConfig();
  const stored = loadTokens();
  let broadcasterId = envBroadcaster ?? stored?.broadcaster_id ?? null;
  if (!broadcasterId) {
    const self = await getSelf();
    broadcasterId = self?.id ?? null;
  }
  if (!broadcasterId) throw new Error('No broadcaster id. Run `npm run auth` first.');

  const reward = await ensureReward(broadcasterId);
  console.log('Reward ready:', JSON.stringify(reward, null, 2));
}

main().catch((err) => {
  console.error('setup-reward failed:', err.message);
  process.exit(1);
});
