import { weightedPick } from './rng.js';

// Example rarity weights (relative). Tune to your economy.
export const DEFAULT_RARITY_WEIGHTS = {
  common: 70,
  uncommon: 20,
  rare: 8,
  epic: 1.5,
  legendary: 0.5,
};

export const PREMIUM_RARITIES = ['rare', 'epic', 'legendary'];

// Build one pack. Server-side weighted random draws, no duplicates within a pack
// when the pool is big enough. Optionally guarantee a premium in the last slot.
export function buildPack(pool, opts = {}) {
  const size = opts.size ?? 5;
  const weights = opts.rarityWeights ?? DEFAULT_RARITY_WEIGHTS;
  const premiumRarities = opts.premiumRarities ?? PREMIUM_RARITIES;
  if (!pool.length) throw new Error('Card pool is empty');

  const weightOf = (c) => weights[c.rarity] ?? weights.common ?? 1;
  const cards = [];
  const used = new Set();

  for (let slot = 0; slot < size; slot++) {
    let pick;
    let attempts = 0;
    do {
      pick = weightedPick(pool, weightOf);
      attempts++;
    } while (used.has(pick.id) && attempts < 50 && pool.length > used.size);
    used.add(pick.id);
    cards.push(pick);
  }

  const hasPremium = cards.some((c) => premiumRarities.includes(c.rarity));
  if (opts.guaranteePremium && size >= 2 && !hasPremium) {
    const premiumPool = pool.filter((c) => premiumRarities.includes(c.rarity));
    if (premiumPool.length) {
      cards[cards.length - 1] = weightedPick(premiumPool, weightOf);
    }
  }

  return cards;
}
