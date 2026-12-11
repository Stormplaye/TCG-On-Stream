// Recency for deterministic leaderboard tie-breaks: the most recent pull wins.
// Prefer lastPulledAt, falling back to acquisition timestamps on legacy inventory.
export function recencyAt(card) {
  return card?.lastPulledAt ?? card?.lastAcquiredAt ?? card?.acquiredAt ?? '';
}

export function recencyMs(value) {
  if (value == null || value === '') return -Infinity;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : -Infinity;
  if (typeof value === 'number') return Number.isFinite(value) ? value : -Infinity;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

export function cardRecencyMs(card) {
  return recencyMs(recencyAt(card));
}

// Sort comparator: newest timestamp first; missing/invalid timestamps sort last.
export function compareRecencyDesc(a, b) {
  const at = recencyMs(a);
  const bt = recencyMs(b);
  if (at === bt) return 0;
  return bt - at;
}
