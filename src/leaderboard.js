import { getAllInventories } from './inventory.js';
import { leaderboardConfig } from './config.js';

// "Top Collection" leaderboard.
// The top collector is ranked by total collection value in apple slices (default),
// tie-broken by unique cards, then packs opened, then name. Configurable via LEADERBOARD_RANK_BY.
// Served as a browser source at /leaderboard; pushed over SSE as { type: "leaderboard", ... }
// after every pack opened, whether or not the leader changed.

export const RANK_BY_OPTIONS = ['totalAppleSlices', 'uniqueCards', 'packsOpened'];

export function getLeaderboard(opts = {}) {
  return buildLeaderboard(getAllInventories(), opts);
}

// Pure ranking. `users` = inventory user records. Returns { title, rankBy, generatedAt, userCount, leader, users }.
export function buildLeaderboard(users, opts = {}) {
  const cfg = { ...leaderboardConfig, ...opts };
  const rankBy = RANK_BY_OPTIONS.includes(cfg.rankBy) ? cfg.rankBy : 'totalAppleSlices';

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
    generatedAt: new Date().toISOString(),
    userCount: ranked.length,
    leader,
    users: limited,
  };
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
  };
}

function compareEntries(a, b, rankBy) {
  // Primary metric (default total apple slices = collection value), then deterministic tie-breaks.
  const primary = (b[rankBy] ?? 0) - (a[rankBy] ?? 0);
  if (primary !== 0) return primary;
  if (rankBy !== 'totalAppleSlices' && b.totalAppleSlices !== a.totalAppleSlices) return b.totalAppleSlices - a.totalAppleSlices;
  if (rankBy !== 'uniqueCards' && b.uniqueCards !== a.uniqueCards) return b.uniqueCards - a.uniqueCards;
  if (rankBy !== 'packsOpened' && b.packsOpened !== a.packsOpened) return b.packsOpened - a.packsOpened;
  return String(a.name).localeCompare(String(b.name)) || String(a.userId ?? '').localeCompare(String(b.userId ?? ''));
}

function nonNegInt(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
