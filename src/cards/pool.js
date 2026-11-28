import { readFileSync } from 'node:fs';
import { paths } from '../config.js';
import { appleSlicesForCard } from './value.js';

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
    c.appleSlices = appleSlicesForCard(c); // canonical value in apple slices
  }
  return cards;
}
