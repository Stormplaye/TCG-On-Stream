import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, rewardConfig } from '../config.js';
import { createCustomReward, listCustomRewards } from './helix.js';

// Create (once) a custom channel-points reward owned by THIS app, or reuse stored one.
// Only the app that created a reward can read its redemptions / settle them.
export async function ensureReward(broadcasterId) {
  if (existsSync(paths.rewardFile)) {
    try {
      const stored = JSON.parse(readFileSync(paths.rewardFile, 'utf8'));
      if (stored?.id) return stored;
    } catch {
      // fall through
    }
  }

  const list = await listCustomRewards(broadcasterId).catch(() => ({ data: [] }));
  const existing = list?.data?.find(
    (r) => r.title === rewardConfig.title && r.is_manageable !== false
  );
  if (existing) {
    saveReward(existing);
    return existing;
  }

  const created = await createCustomReward(broadcasterId, rewardConfig);
  const reward = created?.data?.[0];
  if (!reward) throw new Error('Twitch did not return the created reward.');
  saveReward(reward);
  return reward;
}

function saveReward(reward) {
  mkdirSync(dirname(paths.rewardFile), { recursive: true });
  writeFileSync(paths.rewardFile, JSON.stringify(reward, null, 2));
}
