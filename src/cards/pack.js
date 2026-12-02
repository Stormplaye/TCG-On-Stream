import { weightedPick, secureRandom } from './rng.js';
import { makeFoil, makeGhost, makeMisprint, makeGlitch, withVariants, variantsOf } from './variants.js';
import { appleSlicesForCard } from './value.js';

// Example rarity weights (relative). Tune to your economy.
export const DEFAULT_RARITY_WEIGHTS = {
  common: 70,
  uncommon: 20,
  rare: 8,
  epic: 1.5,
  legendary: 0.5,
  secret: 0.2858617473718539, // exceedingly rare; rarer than legendary. Tuned so P(>=1 secret in 5-card pack)=1/250. Requires a secret pool card.
};

export const PREMIUM_RARITIES = ['rare', 'epic', 'legendary', 'secret'];

// Foil variant.
// At least ONE foil in every pack. Additional foil cards beyond the first are incrementally rarer.
export const FOIL_EXTRA_BASE_WEIGHT = 0.25; // chance weight for extra #1 vs no extra
export const FOIL_EXTRA_RARITY_FALLOFF = 0.5; // extra #N weight *= falloff each additional

// Ghost variant.
// No ghost guaranteed. Slightly rarer than exactly-two-foils in a pack. Can stack.
// PER-SLOT independent — NO one-max-per-pack cap; multiple ghosts per pack possible. Per-card P(ghost) preserved.
export const GHOST_RARITY_FACTOR = 0.8; // raw scalar = P(exactly two foils) * factor; per-slot p = that / packSize

// Misprint variant.
// Exceedingly rare. Even rarer than foil+ghost. No guarantee. Can stack with foil/ghost.
// PER-SLOT independent — NO one-max-per-pack cap; multiple misprints per pack possible. Per-card P(misprint) preserved.
// Tuned so P(>=1 misprint in pack)=1/200 (was 0.01 -> ~1/2364).
export const MISPRINT_RARITY_FACTOR = 0.11844131531281576; // raw scalar = P(foil+ghost) * factor; per-slot p = that / packSize

// Glitch variant. IN PACK ROTATION (applied last, after foil+ghost+misprint). No guarantee. Can stack with all variants.
// PER-SLOT independent — NO one-max cap; multiple glitches per pack possible.
// Value: glitch multiplies card value by 100x. LEVEL PLAYING FIELD WITH MISPRINT: misprint ~1/200 pack + 200x;
// glitch ~1/100 pack + 100x => roughly equal apple-slice contribution (half as rare, half as valuable; not exactly
// equal due to per-slot independence + stacking; see actuals). glitchSlotProbability = GLITCH_RARITY_FACTOR/packSize.
// GLITCH_RARITY_FACTOR=0.01 => P(>=1 glitch in pack) ~1/100 at size 5.
export const GLITCH_RARITY_FACTOR = 0.01; // target P(>=1 glitch in pack); per-slot p = factor / packSize

// Per-slot probability for applyGlitch. Per-card P(glitch) preserved (= GLITCH_RARITY_FACTOR/size at default).
export function glitchSlotProbability(size, rarityFactor = GLITCH_RARITY_FACTOR) {
  if (size <= 0) return 0;
  return rarityFactor / size;
}

// PER-SLOT independent glitch — NO one-max cap; multiple glitches per pack possible. Applied last; can stack.
function applyGlitch(cards, rarityFactor = GLITCH_RARITY_FACTOR) {
  const size = cards.length;
  if (size <= 0) return cards;
  const pSlot = glitchSlotProbability(size, rarityFactor);
  return cards.map((card) => (secureRandom() < pSlot ? makeGlitch(card) : card));
}

export { applyGlitch };

// Build one pack. Server-side weighted random draws, no duplicates within a pack
// when the pool is big enough. Optionally guarantee a premium in the last slot.
// Foil applied AFTER rarity draws/premium. Ghost after foil. Misprint after ghost. Glitch after misprint. Variants stack.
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
  const glitchRarityFactor = opts.glitchRarityFactor ?? GLITCH_RARITY_FACTOR;

  // Normalize raw pool cards first: canonical `variants` + `baseAppleSlices` (pre-variant base value),
  // so explicit raw variants (e.g. `"glitch": true`) work and re-stamping appleSlices is idempotent.
  let result = cards.map((card) => withVariants(card, variantsOf(card)));
  if (opts.foilGuaranteed ?? true) result = applyFoil(result);
  result = applyGhost(result, ghostRarityFactor);
  result = applyMisprint(result, ghostRarityFactor, misprintRarityFactor);
  result = applyGlitch(result, glitchRarityFactor); // applied last; can stack on all variants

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

// No ghost guaranteed. PER-SLOT independent ghost — NO one-max cap; multiple ghosts per pack possible.
// Ghost can stack with foil because slot choice is after foil. Per-card P(ghost) preserved (= ghostPackProbability/size).
function applyGhost(cards, rarityFactor = GHOST_RARITY_FACTOR) {
  const size = cards.length;
  if (size <= 0) return cards;
  const pSlot = ghostSlotProbability(size, rarityFactor);
  return cards.map((card) => (secureRandom() < pSlot ? makeGhost(card) : card));
}

// No misprint guaranteed. PER-SLOT independent misprint — NO one-max cap; multiple misprints per pack possible.
// Applied after foil+ghost; can stack with both. Per-card P(misprint) preserved (= misprintPackProbability/size).
function applyMisprint(
  cards,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  const size = cards.length;
  if (size <= 0) return cards;
  const pSlot = misprintSlotProbability(size, ghostRarityFactor, misprintRarityFactor);
  return cards.map((card) => (secureRandom() < pSlot ? makeMisprint(card) : card));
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

// ghostPackProbability: raw tuning scalar = P(exactly-two-foils) * rarityFactor. Never guaranteed.
// NOTE: with per-slot independent ghost (applyGhost), actual P(>=1 ghost in pack) = ghostSlotProbability... see below;
// actual P(ghost in pack) is NOT exactly this value anymore; multiple ghosts per pack are possible.
export function ghostPackProbability(size, rarityFactor = GHOST_RARITY_FACTOR) {
  return exactlyTwoFoilsProbability(size) * rarityFactor;
}

// Per-slot probability used by applyGhost. Chosen = ghostPackProbability/size to preserve per-card P(ghost).
// Actual P(>=1 ghost in pack) = 1 - (1 - ghostSlotProbability)^size; multiple ghosts per pack possible.
export function ghostSlotProbability(size, rarityFactor = GHOST_RARITY_FACTOR) {
  if (size <= 0) return 0;
  return ghostPackProbability(size, rarityFactor) / size;
}

export function expectedFoilCount(size) {
  const entries = foilCountDistribution(size);
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  if (total <= 0) return 0;
  return entries.reduce((sum, e) => sum + (1 + e.extra) * e.weight, 0) / total;
}

// foilGhostPackProbability: raw tuning scalar (original one-ghost-slot model) = ghostPackProbability * E[k]/size.
// Per-card P(foil+ghost)=this/size is preserved under per-slot ghost; actual P(>=1 foil+ghost in pack) differs.
export function foilGhostPackProbability(size, ghostRarityFactor = GHOST_RARITY_FACTOR) {
  if (size <= 1) return 0;
  return ghostPackProbability(size, ghostRarityFactor) * (expectedFoilCount(size) / size);
}

// misprintPackProbability: raw tuning scalar = foilGhostPackProbability * misprintRarityFactor. No guarantee.
// NOTE: with per-slot independent misprint (applyMisprint), actual P(>=1 misprint in pack) != this value anymore;
// multiple misprints per pack possible. (Input uses original foil+ghost model; actuals differ slightly.)
export function misprintPackProbability(
  size,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  return foilGhostPackProbability(size, ghostRarityFactor) * misprintRarityFactor;
}

// Per-slot probability used by applyMisprint. = misprintPackProbability/size to preserve per-card P(misprint).
// Actual P(>=1 misprint in pack) = 1 - (1 - misprintSlotProbability)^size; multiple misprints per pack possible.
export function misprintSlotProbability(
  size,
  ghostRarityFactor = GHOST_RARITY_FACTOR,
  misprintRarityFactor = MISPRINT_RARITY_FACTOR
) {
  if (size <= 0) return 0;
  return misprintPackProbability(size, ghostRarityFactor, misprintRarityFactor) / size;
}

function shuffle(arr, rand = secureRandom) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
