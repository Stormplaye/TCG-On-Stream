import { randomInt } from 'node:crypto';

// Server-side, cryptographically secure RNG. Returns [0,1).
export function secureRandom() {
  return randomInt(0, 1_000_000_000) / 1_000_000_000;
}

// Pick one item with probability proportional to weightOf(item). Uniform if no weights.
export function weightedPick(items, weightOf, rand = secureRandom) {
  if (!items.length) throw new Error('weightedPick: empty items');
  const total = items.reduce((sum, item) => sum + Math.max(0, weightOf(item) || 0), 0);
  if (total <= 0) return items[Math.floor(rand() * items.length)];
  let r = rand() * total;
  for (const item of items) {
    r -= Math.max(0, weightOf(item) || 0);
    if (r < 0) return item;
  }
  return items[items.length - 1];
}
