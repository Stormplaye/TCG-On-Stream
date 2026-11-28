import { isFoil, isGhost, FOIL_VALUE_MULTIPLIER, GHOST_VALUE_MULTIPLIER } from './variants.js';

// Card value, measured in "apple slices".
// Per-card `appleSlices` (or legacy `apple_slices` / `value`) overrides the rarity default.
// Variant multipliers stack. foil = 1.5x, ghost = 2x, foil+ghost = 3x.

export const DEFAULT_APPLE_SLICES_BY_RARITY = {
  common: 2,
  uncommon: 4,
  rare: 8, // "and so on": doubles each rarity tier
  epic: 16,
  legendary: 32,
};

export function appleSlicesBaseForCard(card) {
  // `baseAppleSlices` preserves value before variant multipliers. `appleSlices` may already be canonical.
  const explicit = card?.baseAppleSlices ?? card?.appleSlices ?? card?.apple_slices ?? card?.value;
  if (typeof explicit === 'number' && Number.isFinite(explicit)) return explicit;
  if (typeof explicit === 'string' && explicit.trim() !== '' && Number.isFinite(Number(explicit))) {
    return Number(explicit);
  }
  const rarity = String(card?.rarity ?? 'common').toLowerCase();
  return DEFAULT_APPLE_SLICES_BY_RARITY[rarity] ?? DEFAULT_APPLE_SLICES_BY_RARITY.common;
}

export function appleSlicesForCard(card) {
  const base = appleSlicesBaseForCard(card);
  const foilMult = isFoil(card) ? FOIL_VALUE_MULTIPLIER : 1;
  const ghostMult = isGhost(card) ? GHOST_VALUE_MULTIPLIER : 1;
  return base * foilMult * ghostMult;
}

export function packAppleSlices(cards) {
  return (cards ?? []).reduce((sum, card) => sum + appleSlicesForCard(card), 0);
}
