import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, rewardConfig, showoffRewardConfig } from '../config.js';
import { createCustomReward, listCustomRewards, updateCustomReward } from './helix.js';

// Create (once) custom channel-points rewards owned by THIS app, or reuse stored ones.
// Only the app that created a reward can read its redemptions / settle them.

export async function ensureReward(broadcasterId) {
  return ensureRewardImpl(broadcasterId, {
    reward: rewardConfig,
    storageFile: paths.rewardFile,
  });
}

export async function ensureShowoffReward(broadcasterId) {
  return ensureRewardImpl(broadcasterId, {
    reward: showoffRewardConfig,
    storageFile: paths.showoffRewardFile,
  });
}

async function ensureRewardImpl(broadcasterId, { reward, storageFile }) {
  if (existsSync(storageFile)) {
    try {
      const stored = JSON.parse(readFileSync(storageFile, 'utf8'));
      if (stored?.id) {
        // Reconcile title/cost/prompt; handles renames e.g. Showoff -> Show Off, Open a Pack -> Open Pack.
        const updated = await updateCustomReward(broadcasterId, stored.id, reward).catch(() => stored);
        const result = updated?.data?.[0] ?? stored;
        saveReward(result, storageFile);
        return result;
      }
    } catch {
      // fall through
    }
  }

  const list = await listCustomRewards(broadcasterId).catch(() => ({ data: [] }));
  const existing = list?.data?.find((r) => r.title === reward.title && r.is_manageable !== false);
  if (existing) {
    saveReward(existing, storageFile);
    return existing;
  }

  const created = await createCustomReward(broadcasterId, reward);
  const result = created?.data?.[0];
  if (!result) throw new Error('Twitch did not return the created reward.');
  saveReward(result, storageFile);
  return result;
}

function saveReward(reward, storageFile) {
  mkdirSync(dirname(storageFile), { recursive: true });
  writeFileSync(storageFile, JSON.stringify(reward, null, 2));
}
