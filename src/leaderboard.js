import { getAllInventories } from './inventory.js';
import { leaderboardConfig } from './config.js';
import { appleSlicesForCard } from './cards/value.js';
import { cardKey } from './cards/variants.js';
import { cardRecencyMs, compareRecencyDesc, recencyAt, recencyMs } from './recency.js';

// "Top Collection" leaderboard.
// The top collector is ranked by total collection value in apple slices (default),
// tie-broken by unique cards, then packs opened, then name. Configurable via LEADERBOARD_RANK_BY.
// Served as a browser source at /leaderboard; pushed over SSE as { type: "leaderboard", ... }
// after every pack opened, whether or not the leader changed.

const RANK_BY_OPTIONS = ['totalAppleSlices', 'uniqueCards', 'packsOpened'];
export const CARD_OF_THE_WEEK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function getLeaderboard(opts = {}) {
  return buildLeaderboard(getAllInventories(), opts);
}

// Pure ranking. `users` = inventory user records.
// Returns { title, rankBy, generatedAt, userCount, leader, users, mostValuableCard }.
// `mostValuableCard` = single highest-value CARD COPY owned anywhere across ALL viewers ("across the chat"),
// independent of who is top collector; per-copy appleSlices (NOT count-weighted); includes `holder`.
export function buildLeaderboard(users, opts = {}) {
  const cfg = { ...leaderboardConfig, ...opts };
  const rankBy = RANK_BY_OPTIONS.includes(cfg.rankBy) ? cfg.rankBy : 'totalAppleSlices';
  const generatedAtDate = opts.now == null ? new Date() : new Date(opts.now);
  const now = Number.isFinite(generatedAtDate.getTime()) ? generatedAtDate : new Date();
  const nowMs = now.getTime();

  const rankedUsers = (users ?? [])
    .map(toLeaderboardEntry)
    .filter((u) => u.packsOpened > 0 || u.cardsOpened > 0 || u.totalAppleSlices > 0);

  rankedUsers.sort((a, b) => compareEntries(a, b, rankBy));

  const ranked = rankedUsers.map((u, i) => ({ ...u, rank: i + 1 }));
  const limited = cfg.limit > 0 ? ranked.slice(0, cfg.limit) : ranked;
  const leader = ranked[0] ?? null;

  return {
    title: cfg.title,
    rankBy,
    generatedAt: now.toISOString(),
    userCount: ranked.length,
    leader,
    users: limited,
    // Separate section: most valuable single card across the whole chat; NOT necessarily the top collector.
    // Scans ALL users' owned (incl. those excluded from the ranked list); null when nobody owns any card.
    mostValuableCard: findMostValuableCard(users ?? []),
    // Best per-copy value pulled in the rolling seven days; recomputed when leaderboard updates, not on a timer.
    cardOfTheWeek: findCardOfTheWeek(users ?? [], nowMs),
  };
}

// Scan every owned card copy across every viewer; pick the single highest per-copy apple-slice value.
// NOT count-weighted (a duplicate doesn't make a card "more valuable"). Deterministic tie-breaks:
// value desc -> most recent pull -> cardKey -> holder userId. Skips count<1 entries.
function findMostValuableCard(users) {
  let best = null;
  for (const user of users ?? []) {
    const holder = {
      userId: user.userId ?? null,
      name: user.userName || user.userLogin || (user.userId != null ? String(user.userId) : 'Unknown'),
      userName: user.userName ?? null,
      userLogin: user.userLogin ?? null,
    };
    for (const card of user.owned ?? []) {
      if (!card) continue;
      if (Number.isFinite(card.count) && card.count < 1) continue; // owned only; count<1 not collected
      const value = appleSlicesForCard(card);
      const key = card.key ?? cardKey(card);
      const candidate = { ...card, appleSlices: value, key, holder };
      if (isMoreValuable(candidate, best)) best = candidate;
    }
  }
  return best;
}

// Highest per-copy value pulled in the last seven days; ties favor the most recent pull.
// Per-key `lastPulledAt` tracks pack pulls; legacy inventory falls back to acquisition timestamps.
function findCardOfTheWeek(users, nowMs) {
  const cutoffMs = nowMs - CARD_OF_THE_WEEK_WINDOW_MS;
  let best = null;

  for (const user of users ?? []) {
    const holder = {
      userId: user.userId ?? null,
      name: user.userName || user.userLogin || (user.userId != null ? String(user.userId) : 'Unknown'),
      userName: user.userName ?? null,
      userLogin: user.userLogin ?? null,
    };
    for (const card of user.owned ?? []) {
      if (!card) continue;
      if (Number.isFinite(card.count) && card.count < 1) continue;
      const pulledAtMs = recencyMs(recencyAt(card));
      if (pulledAtMs === -Infinity || pulledAtMs < cutoffMs || pulledAtMs > nowMs) continue;

      const value = appleSlicesForCard(card);
      const key = card.key ?? cardKey(card);
      const candidate = { ...card, appleSlices: value, key, holder };
      if (isMoreValuable(candidate, best)) best = candidate;
    }
  }
  return best;
}

function isMoreValuable(a, b) {
  if (!b) return true;
  if (a.appleSlices !== b.appleSlices) return a.appleSlices > b.appleSlices;
  // tie: most recently pulled first
  const at = cardRecencyMs(a);
  const bt = cardRecencyMs(b);
  if (at !== bt) return at > bt;
  // then stable key, then holder id
  const ka = String(a.key ?? '');
  const kb = String(b.key ?? '');
  if (ka !== kb) return ka.localeCompare(kb) < 0;
  return String(a.holder?.userId ?? '').localeCompare(String(b.holder?.userId ?? '')) < 0;
}

function toLeaderboardEntry(user) {
  const userLogin = user.userLogin || null;
  const userName = user.userName || null;
  return {
    userId: user.userId ?? null,
    name: userName || userLogin || (user.userId != null ? String(user.userId) : 'Unknown'),
    userName,
    userLogin,
    // The four headline fields for the top collector:
    packsOpened: nonNegInt(user.packsOpened),
    uniqueCards: nonNegInt(user.uniqueCards), // unique cardKeys incl. variants
    uniqueBaseCards: nonNegInt(user.uniqueBaseCards), // distinct base cards, variants ignored
    totalAppleSlices: nonNegInt(user.totalAppleSlices),
    appleSlices: nonNegInt(user.totalAppleSlices), // alias
    collectionValueAppleSlices: nonNegInt(user.totalAppleSlices), // alias
    cardsOpened: nonNegInt(user.cardsOpened),
    lastPackAt: userRecencyAt(user) || null,
  };
}

function userRecencyAt(user) {
  if (recencyMs(user?.lastPackAt) !== -Infinity) return user.lastPackAt;

  let latestAt = '';
  let latestMs = -Infinity;
  for (const card of user?.owned ?? []) {
    const at = recencyAt(card);
    const atMs = recencyMs(at);
    if (atMs > latestMs) {
      latestAt = at;
      latestMs = atMs;
    }
  }
  return latestAt;
}

function compareEntries(a, b, rankBy) {
  // Primary metric (default total apple slices = collection value), then deterministic tie-breaks.
  const primary = (b[rankBy] ?? 0) - (a[rankBy] ?? 0);
  if (primary !== 0) return primary;

  // Any primary-score tie: most recently pulled first.
  const recencyOrder = compareRecencyDesc(userRecencyAt(a), userRecencyAt(b));
  if (recencyOrder !== 0) return recencyOrder;

  if (rankBy !== 'totalAppleSlices' && b.totalAppleSlices !== a.totalAppleSlices) return b.totalAppleSlices - a.totalAppleSlices;
  if (rankBy !== 'uniqueCards' && b.uniqueCards !== a.uniqueCards) return b.uniqueCards - a.uniqueCards;
  if (rankBy !== 'packsOpened' && b.packsOpened !== a.packsOpened) return b.packsOpened - a.packsOpened;
  return String(a.name).localeCompare(String(b.name)) || String(a.userId ?? '').localeCompare(String(b.userId ?? ''));
}

function nonNegInt(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
