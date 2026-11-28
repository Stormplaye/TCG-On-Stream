import { twitchConfig } from './config.js';
import { loadTokens } from './twitch/auth.js';
import { getSelf } from './twitch/helix.js';
import { ensureReward, ensureShowoffReward } from './twitch/rewards.js';

// Create/reuse custom channel-points rewards for this channel. `npm run setup-reward`
// Creates: Open Pack + Show Off.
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
  const showoffReward = await ensureShowoffReward(broadcasterId);
  console.log('Pack reward ready:', JSON.stringify(reward, null, 2));
  console.log('Show Off reward ready:', JSON.stringify(showoffReward, null, 2));
}

main().catch((err) => {
  console.error('setup-reward failed:', err.message);
  process.exit(1);
});
