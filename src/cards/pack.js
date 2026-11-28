import { weightedPick, secureRandom } from './rng.js';
import { makeFoil } from './variants.js';
import { appleSlicesForCard } from './value.js';

// Example rarity weights (relative). Tune to your economy.
export const DEFAULT_RARITY_WEIGHTS = {
  common: 70,
  uncommon: 20,
  rare: 8,
  epic: 1.5,
  legendary: 0.5,
};

export const PREMIUM_RARITIES = ['rare', 'epic', 'legendary'];

// Foil variant.
// At least ONE foil in every pack. Additional foil cards beyond the first are incrementally rarer.
export const FOIL_EXTRA_BASE_WEIGHT = 0.25; // chance weight for extra #1 vs no extra
export const FOIL_EXTRA_RARITY_FALLOFF = 0.5; // extra #N weight *= falloff each additional

// Build one pack. Server-side weighted random draws, no duplicates within a pack
// when the pool is big enough. Optionally guarantee a premium in the last slot.
// Foil applied AFTER rarity draws/premium upgrade; does not remove rarity.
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

  const withFoil = (opts.foilGuaranteed ?? true) ? applyFoil(cards) : cards;

  // Stamp canonical apple-slice value after foil is applied.
  return withFoil.map((card) => ({ ...card, appleSlices: appleSlicesForCard(card) }));
}

function applyFoil(cards) {
  const size = cards.length;
  if (size <= 0) return cards;

  const foilCount = chooseFoilCount(size);
  const slots = shuffle(Array.from({ length: size }, (_, i) => i)).slice(0, foilCount);
  const foilSlots = new Set(slots);

  return cards.map((card, index) => (foilSlots.has(index) ? makeFoil(card) : card));
}

function chooseFoilCount(size) {
  if (size <= 1) return 1; // at least once; only slot is foil

  const maxExtra = size - 1; // k=1 guaranteed; extra = k-1
  const entries = [];
  for (let extra = 0; extra <= maxExtra; extra++) {
    const weight =
      extra === 0
        ? 1
        : FOIL_EXTRA_BASE_WEIGHT * Math.pow(FOIL_EXTRA_RARITY_FALLOFF, extra - 1);
    entries.push({ extra, weight });
  }
  const { extra } = weightedPick(entries, (e) => e.weight);
  return 1 + extra; // k foil cards total, k>=1
}

function shuffle(arr, rand = secureRandom) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
