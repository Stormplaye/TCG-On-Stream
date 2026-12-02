const FOIL_VARIANT = 'foil';
const GHOST_VARIANT = 'ghost';
const MISPRINT_VARIANT = 'misprint';
const GLITCH_VARIANT = 'glitch';

export const FOIL_VALUE_MULTIPLIER = 2;
export const GHOST_VALUE_MULTIPLIER = 8;
export const MISPRINT_VALUE_MULTIPLIER = 200;
export const GLITCH_VALUE_MULTIPLIER = 100;

const VARIANT_NAMES = [FOIL_VARIANT, GHOST_VARIANT, MISPRINT_VARIANT, GLITCH_VARIANT];

// Variants can stack. We keep backwards-compatible `variant`, booleans, plus `variants[]`.
export function variantsOf(card) {
  const out = new Set();
  const add = (name) => {
    if (typeof name !== 'string') return;
    for (const part of name.split(/[+\s,]+/)) {
      const v = part.trim().toLowerCase();
      if (VARIANT_NAMES.includes(v)) out.add(v);
    }
  };

  add(card?.variant);
  for (const v of card?.variants ?? []) add(v);
  if (card?.foil === true) out.add(FOIL_VARIANT);
  if (card?.ghost === true) out.add(GHOST_VARIANT);
  if (card?.misprint === true) out.add(MISPRINT_VARIANT);
  if (card?.glitch === true) out.add(GLITCH_VARIANT);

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

export function isMisprint(card) {
  return variantsOf(card).includes(MISPRINT_VARIANT);
}

export function isGlitch(card) {
  return variantsOf(card).includes(GLITCH_VARIANT);
}

// Same base card + flair; not separate base pool cards.
export function makeFoil(card) {
  return withVariant(card, FOIL_VARIANT);
}

export function makeGhost(card) {
  return withVariant(card, GHOST_VARIANT);
}

export function makeMisprint(card) {
  return withVariant(card, MISPRINT_VARIANT);
}

export function makeGlitch(card) {
  return withVariant(card, GLITCH_VARIANT);
}

function withVariant(card, name) {
  const variants = [...new Set([...variantsOf(card), name])].sort();
  return withVariants(card, variants);
}

export function withVariants(card, variants) {
  const set = [...new Set(variants.filter((v) => VARIANT_NAMES.includes(v)))].sort();
  const key = set.length ? set.join('+') : 'normal';
  return {
    ...card,
    variants: set,
    variant: key,
    foil: set.includes(FOIL_VARIANT),
    ghost: set.includes(GHOST_VARIANT),
    misprint: set.includes(MISPRINT_VARIANT),
    glitch: set.includes(GLITCH_VARIANT),
    baseCardId: card?.baseCardId ?? card?.id ?? null,
    baseAppleSlices:
      card?.baseAppleSlices ?? card?.appleSlices ?? card?.apple_slices ?? card?.value ?? null,
  };
}

// Stable inventory key. normal: c001. variants: c001:foil+ghost+misprint.
export function cardKey(card) {
  const id = String(card?.baseCardId ?? card?.id ?? card?.name ?? 'unknown');
  const key = variantKey(card);
  return key === 'normal' ? id : `${id}:${key}`;
}

// Normalize a user-typed or stored key for case-insensitive matching.
// 'C001' -> 'c001'; 'c001:GHOST+FOIL' -> 'c001:foil+ghost'; 'c001:normal' -> 'c001'.
export function normalizeCardKey(key) {
  const raw = String(key ?? '').trim();
  if (!raw) return '';
  const idx = raw.indexOf(':');
  const id = (idx >= 0 ? raw.slice(0, idx) : raw).trim();
  const variant = idx >= 0 ? raw.slice(idx + 1) : '';
  if (!id) return '';
  return cardKey({ id, variant }).toLowerCase();
}
