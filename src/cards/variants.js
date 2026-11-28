export const FOIL_VARIANT = 'foil';
export const GHOST_VARIANT = 'ghost';

export const FOIL_VALUE_MULTIPLIER = 1.5;
export const GHOST_VALUE_MULTIPLIER = 2;

// Variants can stack. We keep backwards-compatible `variant`, `foil`, `ghost`, plus `variants[]`.
export function variantsOf(card) {
  const out = new Set();
  const add = (name) => {
    if (typeof name !== 'string') return;
    for (const part of name.split(/[+\s,]+/)) {
      const v = part.trim().toLowerCase();
      if (v === FOIL_VARIANT || v === GHOST_VARIANT) out.add(v);
    }
  };

  add(card?.variant);
  for (const v of card?.variants ?? []) add(v);
  if (card?.foil === true) out.add(FOIL_VARIANT);
  if (card?.ghost === true) out.add(GHOST_VARIANT);

  return [...out].sort();
}

export function variantKey(card) {
  const variants = variantsOf(card);
  return variants.length ? variants.join('+') : 'normal';
}

export function isFoil(card) {
  return variantsOf(card).includes(FOIL_VARIANT);
}

export function isGhost(card) {
  return variantsOf(card).includes(GHOST_VARIANT);
}

// A foil is the same base card with flair added, not a separate pool card.
export function makeFoil(card) {
  return withVariant(card, FOIL_VARIANT);
}

// A ghost is the same base card with inverted colors + 2x value; can stack on foil.
export function makeGhost(card) {
  return withVariant(card, GHOST_VARIANT);
}

export function withVariant(card, name) {
  const variants = [...new Set([...variantsOf(card), name])].sort();
  const key = variants.join('+');
  return {
    ...card,
    variants,
    variant: key,
    foil: variants.includes(FOIL_VARIANT),
    ghost: variants.includes(GHOST_VARIANT),
    baseCardId: card?.baseCardId ?? card?.id ?? null,
    baseAppleSlices:
      card?.baseAppleSlices ?? card?.appleSlices ?? card?.apple_slices ?? card?.value ?? null,
  };
}

// Stable inventory key. normal: c001. foil: c001:foil. foil ghost: c001:foil+ghost.
export function cardKey(card) {
  const id = String(card?.baseCardId ?? card?.id ?? card?.name ?? 'unknown');
  const key = variantKey(card);
  return key === 'normal' ? id : `${id}:${key}`;
}
