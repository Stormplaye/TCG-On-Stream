import { readFileSync } from 'node:fs';
import { paths } from '../config.js';
import { appleSlicesForCard, appleSlicesBaseForCard } from './value.js';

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
