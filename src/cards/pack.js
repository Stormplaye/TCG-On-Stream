import { weightedPick, secureRandom } from './rng.js';
import { makeFoil, makeGhost, makeMisprint } from './variants.js';
import { appleSlicesForCard } from './value.js';

// Example rarity weights (relative). Tune to your economy.
export const DEFAULT_RARITY_WEIGHTS = {
  common: 70,
  uncommon: 20,
  rare: 8,
  epic: 1.5,
  legendary: 0.5,
  lore: 0.05, // exceedingly rare; rarer than legendary. Tune; lore requires a lore pool card.
};

export const PREMIUM_RARITIES = ['rare', 'epic', 'legendary', 'lore'];

// Foil variant.
// At least ONE foil in every pack. Additional foil cards beyond the first are incrementally rarer.
export const FOIL_EXTRA_BASE_WEIGHT = 0.25; // chance weight for extra #1 vs no extra
export const FOIL_EXTRA_RARITY_FALLOFF = 0.5; // extra #N weight *= falloff each additional

// Ghost variant.
// No ghost guaranteed. Slightly rarer than exactly-two-foils in a pack. Can stack.
export const GHOST_RARITY_FACTOR = 0.8; // P(ghost in pack) = P(exactly two foils) * factor

// Misprint variant.
// Exceedingly rare. Even rarer than foil+ghost. No guarantee. Can stack with foil/ghost.
export const MISPRINT_RARITY_FACTOR = 0.01; // P(misprint) = P(foil+ghost) * factor

// Build one pack. Server-side weighted random draws, no duplicates within a pack
// when the pool is big enough. Optionally guarantee a premium in the last slot.
// Foil applied AFTER rarity draws/premium. Ghost after foil. Misprint after ghost. Variants stack.
export function buildPack(pool, opts = {}) {
  const size = Math.max(0, Math.floor(opts.size ?? 5));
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

  const ghostRarityFactor = opts.ghostRarityFactor ?? GHOST_RARITY_FACTOR;
  const misprintRarityFactor = opts.misprintRarityFactor ?? MISPRINT_RARITY_FACTOR;

  let result = cards;
  if (opts.foilGuaranteed ?? true) result = applyFoil(result);
  result = applyGhost(result, ghostRarityFactor);
  result = applyMisprint(result, ghostRarityFactor, misprintRarityFactor);

  // Stamp canonical apple-slice value after all variants are applied.
  return result.map((card) => ({ ...card, appleSlices: appleSlicesForCard(card) }));
}

function applyFoil(cards) {
  const size = cards.length;
  if (size <= 0) return cards;

  const foilCount = chooseFoilCount(size);
  const slots = shuffle(Array.from({ length: size }, (_, i) => i)).slice(0, foilCount);
  const foilSlots = new Set(slots);

  return cards.map((card, index) => (foilSlots.has(index) ? makeFoil(card) : card));
}

// No ghost guaranteed. One ghost slot max per pack. Ghost can stack with foil because slot choice is after foil.
function applyGhost(cards, rarityFactor = GHOST_RARITY_FACTOR) {
  const size = cards.length;
  if (size <= 0) return cards;
  if (secureRandom() >= ghostPackProbability(size, rarityFactor)) return cards;

  const slot = shuffle(Array.from({ length: size }, (_, i) => i))[0];
  return cards.map((card, index) => (index === slot ? makeGhost(card) : card));
}

// No misprint guaranteed. One misprint slot max per pack. Applied after foil+ghost; can stack with both.
function applyMisprint(
  cards,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  const size = cards.length;
  if (size <= 0) return cards;
  if (secureRandom() >= misprintPackProbability(size, ghostRarityFactor, misprintRarityFactor)) return cards;

  const slot = shuffle(Array.from({ length: size }, (_, i) => i))[0];
  return cards.map((card, index) => (index === slot ? makeMisprint(card) : card));
}

function chooseFoilCount(size) {
  if (size <= 1) return 1; // at least once; only slot is foil

  const entries = foilCountDistribution(size);
  const { extra } = weightedPick(entries, (e) => e.weight);
  return 1 + extra; // k foil cards total, k>=1
}

// Distribution of k=foils. k=1 guaranteed; extra=k-1 weights decrease.
function foilCountDistribution(size) {
  if (size <= 1) return [{ extra: 0, weight: 1 }];
  const maxExtra = size - 1;
  const entries = [];
  for (let extra = 0; extra <= maxExtra; extra++) {
    const weight =
      extra === 0
        ? 1
        : FOIL_EXTRA_BASE_WEIGHT * Math.pow(FOIL_EXTRA_RARITY_FALLOFF, extra - 1);
    entries.push({ extra, weight });
  }
  return entries;
}

export function exactlyTwoFoilsProbability(size) {
  const entries = foilCountDistribution(size);
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  if (total <= 0) return 0;
  const two = entries.find((e) => e.extra === 1); // k=2
  return two ? two.weight / total : 0;
}

// P(ghost in pack). Slightly rarer than exactly-two-foils. Never guaranteed.
export function ghostPackProbability(size, rarityFactor = GHOST_RARITY_FACTOR) {
  return exactlyTwoFoilsProbability(size) * rarityFactor;
}

export function expectedFoilCount(size) {
  const entries = foilCountDistribution(size);
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  if (total <= 0) return 0;
  return entries.reduce((sum, e) => sum + (1 + e.extra) * e.weight, 0) / total;
}

// P(foil+ghost). Ghost slot is chosen uniformly after foil; needs at least 2 slots.
export function foilGhostPackProbability(size, ghostRarityFactor = GHOST_RARITY_FACTOR) {
  if (size <= 1) return 0;
  return ghostPackProbability(size, ghostRarityFactor) * (expectedFoilCount(size) / size);
}

// P(misprint in pack). Exceedingly rare; rarer than foil+ghost. No guarantee.
export function misprintPackProbability(
  size,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  return foilGhostPackProbability(size, ghostRarityFactor) * misprintRarityFactor;
}

// P(foil + ghost + misprint all on one card). Possible if P(misprint)>0 and P(foil+ghost)>0.
export function foilGhostMisprintPackProbability(
  size,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  const pFoilGhost = foilGhostPackProbability(size, ghostRarityFactor);
  const pMisprint = misprintPackProbability(size, ghostRarityFactor, misprintRarityFactor);
  // Misprint slot must be same slot that has foil+ghost. `applyMisprint` slot is uniform after ghost.
  return (pMisprint * pFoilGhost) / size;
}

function shuffle(arr, rand = secureRandom) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
