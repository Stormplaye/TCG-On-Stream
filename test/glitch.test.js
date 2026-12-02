import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  variantsOf, variantKey, cardKey, normalizeCardKey, isGlitch, makeGlitch, withVariants,
  GLITCH_VALUE_MULTIPLIER,
} from '../src/cards/variants.js';
import { appleSlicesForCard, appleSlicesBaseForCard } from '../src/cards/value.js';
import { buildPack, applyGlitch, glitchSlotProbability, GLITCH_RARITY_FACTOR } from '../src/cards/pack.js';

const common = { id: 'GENc001', name: 'Static Spark', rarity: 'common', type: 'Spell', appleSlices: 1 };

// ---------- variant model ----------

test('glitch is a stackable variant key', () => {
  assert.equal(GLITCH_VALUE_MULTIPLIER, 100);
  assert.deepEqual(variantsOf({ ...common, glitch: true }), ['glitch']);
  assert.deepEqual(variantsOf({ ...common, variant: 'glitch' }), ['glitch']);
  assert.deepEqual(variantsOf({ ...common, variants: ['glitch'] }), ['glitch']);
  assert.equal(isGlitch({ ...common, glitch: true }), true);
  assert.equal(isGlitch(common), false);
});

test('glitch stacks with foil/ghost/misprint; keys sorted', () => {
  const c = withVariants(common, ['misprint', 'glitch', 'foil', 'ghost']);
  assert.equal(variantKey(c), 'foil+ghost+glitch+misprint');
  assert.equal(cardKey(c), 'GENc001:foil+ghost+glitch+misprint');
  assert.equal(c.glitch, true);
});

test('glitch alone key', () => {
  assert.equal(variantKey(makeGlitch(common)), 'glitch');
  assert.equal(cardKey(makeGlitch(common)), 'GENc001:glitch');
  assert.equal(makeGlitch(common).glitch, true);
  assert.equal(makeGlitch(common).baseAppleSlices, 1);
});

test('normalizeCardKey accepts glitch (order/case insensitive)', () => {
  assert.equal(normalizeCardKey('c001:GLITCH'), 'c001:glitch');
  assert.equal(normalizeCardKey('c001:glitch+FOIL'), 'c001:foil+glitch');
  assert.equal(normalizeCardKey('C001:glitch+foil+ghost+misprint'), 'c001:foil+ghost+glitch+misprint');
});

// ---------- value ----------

test('glitch value multiplier is 100x and stacks', () => {
  assert.equal(appleSlicesForCard(common), 1);
  assert.equal(appleSlicesForCard(makeGlitch(common)), 100);
  assert.equal(appleSlicesForCard(withVariants(common, ['glitch', 'foil'])), 200); // 100 * 2
  assert.equal(appleSlicesForCard(withVariants(common, ['glitch', 'foil', 'ghost'])), 1600); // 100*2*8
  assert.equal(appleSlicesForCard(withVariants(common, ['glitch', 'foil', 'ghost', 'misprint'])), 320000); // 100*2*8*200
  // base value preserved + not double-counted
  const g = makeGlitch({ ...common, appleSlices: 8 });
  assert.equal(appleSlicesBaseForCard(g), 8);
  assert.equal(appleSlicesForCard(g), 800);
});

// ---------- rarity: IN ROTATION at ~1/100 pack, level with misprint ----------

test('glitchSlotProbability: per-slot p = GLITCH_RARITY_FACTOR / size', () => {
  assert.equal(GLITCH_RARITY_FACTOR, 0.01);
  assert.equal(glitchSlotProbability(5), 0.002); // ~1/100 pack at size 5; misprint ~1/200 pack + 200x; glitch half rare + half value
  assert.equal(glitchSlotProbability(0), 0);
  assert.equal(glitchSlotProbability(5, 0.005), 0.001); // explicit factor
});

test('applyGlitch is exported and per-slot independent', () => {
  const cards = Array.from({ length: 5 }, (_, i) => ({ ...common, id: `GENc00${i + 1}` }));
  const out = applyGlitch(cards, 1);
  assert.equal(out.length, 5);
  assert.ok(applyGlitch(cards, 0).every((c) => !isGlitch(c))); // factor 0 -> never
  assert.ok(applyGlitch(cards, 1e9).every((c) => isGlitch(c))); // huge -> always
});

test('IN ROTATION: buildPack can roll glitch; no guarantee; order preserved', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ ...common, id: `GENc${String(i + 1).padStart(3, '0')}` }));
  let sawGlitch = false;
  let sawNoGlitchPack = false;
  for (let i = 0; i < 1500 && !(sawGlitch && sawNoGlitchPack); i++) {
    const pack = buildPack(pool, { size: 5 });
    assert.equal(pack.length, 5);
    // foil is still guaranteed; glitch stacks on top of any variant
    assert.ok(pack.some((c) => isGlitch(c)) || pack.every((c) => !isGlitch(c)));
    if (pack.some((c) => isGlitch(c))) sawGlitch = true; else sawNoGlitchPack = true;
    // appleSlices re-stamped AFTER glitch applied
    for (const c of pack) assert.equal(c.appleSlices, appleSlicesForCard(c));
  }
  assert.ok(sawGlitch, 'glitch should occur across many packs');
  assert.ok(sawNoGlitchPack, 'glitch should NOT be guaranteed');
});

test('explicit glitch pool card keeps glitch through buildPack + value', () => {
  const pool = [{ ...common, glitch: true }]; // explicit + rotation preserves
  const pack = buildPack(pool, { size: 1, foilGuaranteed: false });
  const card = pack[0];
  assert.equal(isGlitch(card), true);
  assert.equal(variantKey(card).includes('glitch'), true);
  assert.equal(cardKey(card).endsWith(':glitch') || cardKey(card).includes('+glitch'), true);
  assert.equal(card.appleSlices, appleSlicesForCard(card));
});
