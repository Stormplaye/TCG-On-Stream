import { readFileSync } from 'node:fs';
import { paths } from '../config.js';
import { appleSlicesForCard, appleSlicesBaseForCard } from './value.js';

// Number of leading characters of a card id that identify its set. e.g. GENc001 -> 'GEN'.
export const ID_PREFIX_LENGTH = 3;

// The set key for a card: first 3 letters of its id (NOT the free-form `card.set` field).
export function cardIdPrefix(card) {
  const id = String(card?.id ?? card?.baseCardId ?? '').trim();
  return id.slice(0, ID_PREFIX_LENGTH).toUpperCase();
}

// Normalize a requested set selector to the same 3-letter key. `GEN`, `gen`, `GENESIS` -> 'GEN'.
export function normalizeSetPrefix(prefix) {
  return String(prefix ?? '').trim().slice(0, ID_PREFIX_LENGTH).toUpperCase();
}

// Filter a pool to cards whose id starts with the given 3-letter set prefix.
export function filterPoolByPrefix(pool, prefix) {
  const want = normalizeSetPrefix(prefix);
  if (!want) return [];
  return (pool ?? []).filter((card) => cardIdPrefix(card) === want);
}

// Load the card pool from data/cards.json.
export function loadCardPool() {
  const raw = readFileSync(paths.cardsFile, 'utf8');
  const cards = JSON.parse(raw);
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new Error(`Card pool ${paths.cardsFile} is empty.`);
  }
  for (const c of cards) {
    if (!c.id || !c.name) throw new Error(`Card missing id/name: ${JSON.stringify(c)}`);
    if (!c.rarity) c.rarity = 'common';
    c.baseAppleSlices = appleSlicesBaseForCard(c); // pre-foil value; final appleSlices applies stacked variant multipliers
    c.appleSlices = appleSlicesForCard(c); // canonical final value in apple slices
  }
  return cards;
}
