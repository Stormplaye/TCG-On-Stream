export const FOIL_VARIANT = 'foil';
export const FOIL_VALUE_MULTIPLIER = 1.5;

// A foil is the same base card with flair added, not a separate pool card.
export function isFoil(card) {
  return card?.variant === FOIL_VARIANT || card?.foil === true;
}

export function makeFoil(card) {
  const baseAppleSlices =
    card?.baseAppleSlices ?? card?.appleSlices ?? card?.apple_slices ?? card?.value ?? null;
  return {
    ...card,
    variant: FOIL_VARIANT,
    foil: true,
    baseCardId: card?.baseCardId ?? card?.id ?? null,
    baseAppleSlices,
  };
}

// Stable inventory key: normal card id vs variant key (e.g. c001 vs c001:foil).
export function cardKey(card) {
  const id = String(card?.baseCardId ?? card?.id ?? card?.name ?? 'unknown');
  const variant = isFoil(card) ? FOIL_VARIANT : String(card?.variant ?? 'normal');
  return variant === 'normal' || variant === 'base' ? id : `${id}:${variant}`;
}
