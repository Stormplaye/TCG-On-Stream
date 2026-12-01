import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, rewardConfig, showoffRewardConfig, setPackRewardConfig, setPackConfig } from '../config.js';
import { createCustomReward, listCustomRewards, updateCustomReward } from './helix.js';
import { loadCardPool, filterPoolByPrefix, normalizeSetPrefix } from '../cards/pool.js';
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

// Third, separate redeem. Opens a pack restricted to one set (first 3 letters of card id).
// `setPrefix` = which set; change `SET_PACK_PREFIX` manually. Stored in `set-pack-reward.json`.
export async function ensureSetPackReward(broadcasterId) {
  const setPrefix = normalizeSetPrefix(setPackConfig.setPrefix);
  let setCardCount = 0;
  try {
    setCardCount = filterPoolByPrefix(loadCardPool(), setPrefix).length;
  } catch {
    setCardCount = 0;
  }
  return ensureRewardImpl(broadcasterId, {
    reward: {
      ...setPackRewardConfig,
      prompt: formatRewardPrompt(setPackRewardConfig.prompt, { cardCount: setCardCount, set: setPrefix }),
    },
    storageFile: paths.setPackRewardFile,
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

// Twitch custom reward prompt max 200 chars. {cardCount}=base pool size (or filtered set size);
// {packSize}=PACK_SIZE; {set}/{prefix}=selected set prefix. `opts.cardCount`/`opts.set` override.
export function formatRewardPrompt(template, opts = {}) {
  let cardCount = opts.cardCount;
  if (cardCount === undefined) {
    try {
      cardCount = loadCardPool().length;
    } catch {
      cardCount = 0;
    }
  }
  const packSize = packConfig.size ?? 5;
  const set = opts.set ?? normalizeSetPrefix(setPackConfig.setPrefix);
  const text = String(template ?? '')
    .replaceAll('{cardCount}', String(cardCount))
    .replaceAll('{packSize}', String(packSize))
    .replaceAll('{cards}', String(cardCount))
    .replaceAll('{set}', String(set))
    .replaceAll('{prefix}', String(set));
  return text.length <= 200 ? text : text.slice(0, 197) + '...';
}
