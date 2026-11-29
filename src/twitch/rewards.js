import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, rewardConfig, showoffRewardConfig } from '../config.js';
import { createCustomReward, listCustomRewards, updateCustomReward } from './helix.js';
import { loadCardPool } from '../cards/pool.js';
import { packConfig } from '../config.js';

// Create (once) custom channel-points rewards owned by THIS app, or reuse stored ones.
// Only the app that created a reward can read its redemptions / settle them.

export async function ensureReward(broadcasterId) {
  return ensureRewardImpl(broadcasterId, {
    reward: { ...rewardConfig, prompt: formatRewardPrompt(rewardConfig.prompt) },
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
        // Do not silently swallow update errors; `npm run setup-reward` should show why Twitch didn't update.
        const updated = await updateCustomReward(broadcasterId, stored.id, reward);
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
    // No local stored file but reward already exists: reconcile prompt/cost/title on Twitch before reuse.
    const updated = await updateCustomReward(broadcasterId, existing.id, reward);
    const result = updated?.data?.[0] ?? existing;
    saveReward(result, storageFile);
    return result;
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

// Twitch custom reward prompt max 200 chars. {cardCount}=base pool size; {packSize}=PACK_SIZE.
export function formatRewardPrompt(template) {
  let cardCount = 0;
  try {
    cardCount = loadCardPool().length;
  } catch {
    cardCount = 0;
  }
  const packSize = packConfig.size ?? 5;
  const text = String(template ?? '')
    .replaceAll('{cardCount}', String(cardCount))
    .replaceAll('{packSize}', String(packSize))
    .replaceAll('{cards}', String(cardCount));
  return text.length <= 200 ? text : text.slice(0, 197) + '...';
}
