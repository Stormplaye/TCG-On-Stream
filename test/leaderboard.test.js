import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolate inventory in a scratch dir BEFORE importing config/inventory.
const scratch = mkdtempSync(join(tmpdir(), 'lb-test-'));
process.env.DATA_DIR = scratch;
process.env.PACK_SIZE = '5';
process.env.LEADERBOARD_RANK_BY = 'totalAppleSlices';

const inventory = await import('../src/inventory.js');
const { getLeaderboard, buildLeaderboard, CARD_OF_THE_WEEK_WINDOW_MS } = await import('../src/leaderboard.js');

function commonCard(id) {
  return { id, name: id, rarity: 'common', appleSlices: 1 };
}

test('derivePacksOpened rounds cardsOpened / packSize', () => {
  assert.equal(inventory.derivePacksOpened(690, 5), 138);
  assert.equal(inventory.derivePacksOpened(310, 5), 62);
  assert.equal(inventory.derivePacksOpened(0, 5), 0);
  assert.equal(inventory.derivePacksOpened(5, 0), 5); // guard size>=1
});

test('grantCards counts packsOpened per viewer and persists userName', () => {
  inventory.grantCards('u1', 'alice', [commonCard('c001')], 'Alice', { packs: 1 });
  let s = inventory.getCollectionSummary('u1');
  assert.equal(s.packsOpened, 1);
  assert.equal(s.name, 'Alice');
  assert.equal(s.userName, 'Alice');

  inventory.grantCards('u1', 'alice', [commonCard('c001')], 'Alice', { packs: 1 });
  s = inventory.getCollectionSummary('u1');
  assert.equal(s.packsOpened, 2);
});

test('packsOpenedOf falls back to cardsOpened/packSize for legacy records', () => {
  assert.equal(inventory.packsOpenedOf({ cardsOpened: 10 }), 2);
  assert.equal(inventory.packsOpenedOf({ packsOpened: 7, cardsOpened: 10 }), 7);
});

test('leaderboard ranks top collector by total apple slices', () => {
  // u1 already has 2 packs / 2 cards; make u2 out-collect u1.
  inventory.grantCards('u2', 'bob', [
    { id: 'c001', name: 'c001', rarity: 'legendary', appleSlices: 74 },
    commonCard('c002'), commonCard('c003'), commonCard('c004'), commonCard('c005'),
  ], 'Bob', { packs: 1 });

  const lb = getLeaderboard();
  assert.equal(lb.title, 'Top Collection');
  assert.equal(lb.rankBy, 'totalAppleSlices');
  assert.ok(lb.leader, 'has a leader');
  assert.equal(lb.leader.userId, 'u2');
  assert.equal(lb.leader.name, 'Bob');
  assert.equal(lb.leader.packsOpened, 1);
  assert.ok(lb.leader.uniqueCards >= 5);
  assert.equal(lb.leader.totalAppleSlices, lb.leader.appleSlices);
  assert.equal(lb.leader.rank, 1);

  // every user present + ranked
  assert.equal(lb.userCount, lb.users.length);
  assert.equal(lb.users[0].userId, lb.leader.userId);

  // required headline fields exist
  for (const k of ['name', 'packsOpened', 'uniqueCards', 'totalAppleSlices']) {
    assert.ok(k in lb.leader, `leader has ${k}`);
  }
});

test('empty inventory -> no leader', () => {
  const lb = buildLeaderboard([], {});
  assert.equal(lb.leader, null);
  assert.deepEqual(lb.users, []);
  assert.equal(lb.userCount, 0);
  assert.equal(lb.title, 'Top Collection');
});

test('users with no cards are excluded', () => {
  const lb = buildLeaderboard([{ userId: 'x', userLogin: 'x', packsOpened: 0, cardsOpened: 0, totalAppleSlices: 0, uniqueCards: 0 }], {});
  assert.equal(lb.leader, null);
  assert.equal(lb.userCount, 0);
});

test('rankBy can be switched', () => {
  const users = [
    { userId: 'a', userLogin: 'a', packsOpened: 1, cardsOpened: 5, totalAppleSlices: 100, uniqueCards: 5 },
    { userId: 'b', userLogin: 'b', packsOpened: 9, cardsOpened: 45, totalAppleSlices: 50, uniqueCards: 10 },
  ];
  assert.equal(buildLeaderboard(users, { rankBy: 'totalAppleSlices' }).leader.userId, 'a');
  assert.equal(buildLeaderboard(users, { rankBy: 'packsOpened' }).leader.userId, 'b');
  assert.equal(buildLeaderboard(users, { rankBy: 'uniqueCards' }).leader.userId, 'b');
});

// ---------- most valuable single card across the chat ----------

test('mostValuableCard: null when nobody owns any card', () => {
  assert.equal(buildLeaderboard([], {}).mostValuableCard, null);
  assert.equal(buildLeaderboard([{ userId: 'x', userLogin: 'x', owned: [] }], {}).mostValuableCard, null);
  assert.equal(buildLeaderboard([{ userId: 'x', userLogin: 'x', packsOpened: 0, cardsOpened: 0, totalAppleSlices: 0 }], {}).mostValuableCard, null);
});

test('mostValuableCard: picks single highest-value card across ALL viewers', () => {
  const users = [
    { userId: 'a', userName: 'Alice', owned: [
      { id: 'c001', name: 'Common', rarity: 'common', appleSlices: 1, baseAppleSlices: 1, key: 'c001', count: 3 },
    ] },
    { userId: 'b', userName: 'Bob', owned: [
      { id: 'GENs001', name: 'Natilas', rarity: 'secret', appleSlices: 168, baseAppleSlices: 168, key: 'GENs001', count: 1 },
    ] },
  ];
  const mv = buildLeaderboard(users, {}).mostValuableCard;
  assert.ok(mv);
  assert.equal(mv.name, 'Natilas');
  assert.equal(mv.appleSlices, 168);
  assert.equal(mv.holder.userId, 'b');
  assert.equal(mv.holder.name, 'Bob');
});

test('mostValuableCard: NOT necessarily the top collector', () => {
  const users = [
    // Alice: huge total collection (many cheap cards) -> leader
    { userId: 'a', userName: 'Alice', cardsOpened: 100, totalAppleSlices: 100, uniqueCards: 100, packsOpened: 20,
      owned: Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, name: `c${i}`, rarity: 'common', appleSlices: 1, baseAppleSlices: 1, key: `c${i}`, count: 1 })) },
    // Bob: tiny collection but holds the single most valuable card
    { userId: 'b', userName: 'Bob', cardsOpened: 1, totalAppleSlices: 74, uniqueCards: 1, packsOpened: 1,
      owned: [{ id: 'GENl001', name: 'Cosmic Erasure', rarity: 'legendary', appleSlices: 74, baseAppleSlices: 74, key: 'GENl001', count: 1 }] },
  ];
  const lb = buildLeaderboard(users, {});
  assert.equal(lb.leader.userId, 'a'); // top collector
  assert.equal(lb.mostValuableCard.holder.userId, 'b'); // most valuable card holder differs
  assert.notEqual(lb.mostValuableCard.holder.userId, lb.leader.userId);
});

test('mostValuableCard: per-copy value, NOT count-weighted', () => {
  const users = [
    { userId: 'a', owned: [{ id: 'c001', name: 'Common', rarity: 'common', appleSlices: 1, baseAppleSlices: 1, key: 'c001', count: 9999 }] },
    { userId: 'b', owned: [{ id: 'c002', name: 'Rare', rarity: 'rare', appleSlices: 8, baseAppleSlices: 8, key: 'c002', count: 1 }] },
  ];
  const mv = buildLeaderboard(users, {}).mostValuableCard;
  assert.equal(mv.id, 'c002'); // 8 > 1 even though other has 9999 copies
});

test('mostValuableCard: variant multipliers + appleSlices recompute', () => {
  const users = [
    { userId: 'a', owned: [{ id: 'c001', name: 'X', rarity: 'common', appleSlices: 1, baseAppleSlices: 1, key: 'c001', count: 1 }] },
    { userId: 'b', owned: [{ id: 'c001', name: 'X', rarity: 'common', appleSlices: 200, baseAppleSlices: 1, variant: 'glitch+misprint', variants: ['glitch', 'misprint'], glitch: true, misprint: true, key: 'c001:glitch+misprint', count: 1 }] },
  ];
  const mv = buildLeaderboard(users, {}).mostValuableCard;
  assert.equal(mv.key, 'c001:glitch+misprint');
  // appleSlicesForCard recomputes base(1) * misprint 200 * glitch 100 = 20000; not trusting stamped appleSlices=200
  assert.equal(mv.appleSlices, 20000);
  assert.equal(mv.holder.userId, 'b');
});

test('mostValuableCard: deterministic tie-breaks (value -> most recent pull -> key)', () => {
  const mk = (key, lastPulledAt, userId) => ({ userId, owned: [{ id: key, name: key, rarity: 'rare', appleSlices: 8, baseAppleSlices: 8, key, lastPulledAt, count: 1 }] });
  // equal value; most recently pulled wins regardless of user order
  let mv = buildLeaderboard([mk('c001', '2026-01-01T00:00:00Z', 'a'), mk('c999', '2026-01-02T00:00:00Z', 'b')], {}).mostValuableCard;
  assert.equal(mv.key, 'c999');
  // equal value + equal lastPulledAt; lowest key wins
  mv = buildLeaderboard([mk('c999', '2026-01-01T00:00:00Z', 'a'), mk('c001', '2026-01-01T00:00:00Z', 'b')], {}).mostValuableCard;
  assert.equal(mv.key, 'c001');
});

// ---------- leaderboard-wide recency tie-breaks ----------

test('every leaderboard ranking breaks primary ties in favor of the most recent pull', () => {
  for (const rankBy of ['totalAppleSlices', 'uniqueCards', 'packsOpened']) {
    const mk = (userId, lastPackAt, uniqueCards = 1) => ({
      userId,
      name: userId,
      packsOpened: 1,
      cardsOpened: 1,
      totalAppleSlices: 1,
      uniqueCards,
      lastPackAt,
    });
    const lb = buildLeaderboard([
      mk('old', '2026-12-01T00:00:00Z', 1),
      mk('new', '2026-12-02T00:00:00Z', 1),
    ], { rankBy, now: '2026-12-03T00:00:00Z' });
    assert.equal(lb.leader.userId, 'new', rankBy);
  }
});

test('recency comes before secondary tie-breaks when the primary score is tied', () => {
  const lb = buildLeaderboard([
    { userId: 'old', name: 'old', packsOpened: 9, cardsOpened: 9, totalAppleSlices: 1, uniqueCards: 9, lastPackAt: '2026-12-01T00:00:00Z' },
    { userId: 'new', name: 'new', packsOpened: 1, cardsOpened: 1, totalAppleSlices: 1, uniqueCards: 1, lastPackAt: '2026-12-02T00:00:00Z' },
  ], { rankBy: 'totalAppleSlices' });
  assert.equal(lb.leader.userId, 'new');
});

test('recency falls back to lastAcquiredAt / acquiredAt on legacy inventory', () => {
  const mk = (userId, acquiredAt, lastAcquiredAt = null) => ({
    userId,
    owned: [{ id: userId, name: userId, rarity: 'common', baseAppleSlices: 1, key: userId, acquiredAt, lastAcquiredAt, count: 1 }],
  });
  const lb = buildLeaderboard([mk('old', '2026-12-01T00:00:00Z'), mk('new', '2026-12-02T00:00:00Z')], {});
  assert.equal(lb.mostValuableCard.holder.userId, 'new');
});

// ---------- card of the week ----------

const WEEK_NOW = Date.parse('2026-12-11T12:00:00.000Z');
const WEEK_NOW_ISO = new Date(WEEK_NOW).toISOString();
function weekCard(key, lastPulledAt, baseAppleSlices = 1, userId = 'a') {
  return {
    id: key,
    name: key,
    rarity: 'common',
    baseAppleSlices,
    appleSlices: baseAppleSlices,
    key,
    count: 1,
    lastPulledAt,
    userId,
  };
}
function weekUser(userId, owned) {
  return { userId, name: userId, userName: userId, owned, packsOpened: owned.length, cardsOpened: owned.length, totalAppleSlices: 1 };
}
function cardOfTheWeek(users, now = WEEK_NOW) {
  return buildLeaderboard(users, { now }).cardOfTheWeek;
}

test('cardOfTheWeek: null when no card was pulled in the last seven days', () => {
  assert.equal(cardOfTheWeek([]), null);
  assert.equal(cardOfTheWeek([weekUser('a', [])]), null);
  assert.equal(cardOfTheWeek([weekUser('a', [weekCard('old', new Date(WEEK_NOW - CARD_OF_THE_WEEK_WINDOW_MS - 1).toISOString(), 100)])]), null);
  assert.equal(cardOfTheWeek([weekUser('a', [weekCard('expired', '2026-12-01T00:00:00Z', 100)])]), null);
});

test('cardOfTheWeek: picks highest per-copy value pulled within seven days across ALL viewers', () => {
  const users = [
    weekUser('a', [
      weekCard('expired-secret', new Date(WEEK_NOW - CARD_OF_THE_WEEK_WINDOW_MS - 1).toISOString(), 168, 'a'),
      weekCard('recent-rare', new Date(WEEK_NOW - 60_000).toISOString(), 8, 'a'),
    ]),
    weekUser('b', [weekCard('recent-legendary', new Date(WEEK_NOW - 120_000).toISOString(), 74, 'b')]),
  ];
  const cw = cardOfTheWeek(users);
  assert.equal(cw.id, 'recent-legendary');
  assert.equal(cw.holder.userId, 'b');
  assert.equal(cw.appleSlices, 74);
});

test('cardOfTheWeek: seven-day boundary is inclusive; count<1 and future pulls are excluded', () => {
  assert.equal(cardOfTheWeek([weekUser('a', [weekCard('boundary', new Date(WEEK_NOW - CARD_OF_THE_WEEK_WINDOW_MS).toISOString(), 100)])]).id, 'boundary');
  const excluded = [weekUser('a', [
    { ...weekCard('unowned', WEEK_NOW_ISO, 100), count: 0 },
    weekCard('future', new Date(WEEK_NOW + 1).toISOString(), 200),
    weekCard('current', WEEK_NOW_ISO, 1),
  ])];
  assert.equal(cardOfTheWeek(excluded).id, 'current');
});

test('cardOfTheWeek: value is per copy, not count-weighted; ties favor recency then key', () => {
  const oldCopy = weekCard('old', new Date(WEEK_NOW - 120_000).toISOString(), 8, 'a');
  const newCopy = weekCard('new', new Date(WEEK_NOW - 60_000).toISOString(), 8, 'b');
  let cw = cardOfTheWeek([weekUser('a', [{ ...oldCopy, count: 9999 }]), weekUser('b', [newCopy])]);
  assert.equal(cw.id, 'new');

  cw = cardOfTheWeek([weekUser('a', [weekCard('c999', WEEK_NOW_ISO, 8, 'a')]), weekUser('b', [weekCard('c001', WEEK_NOW_ISO, 8, 'b')])]);
  assert.equal(cw.key, 'c001');
});

test('cardOfTheWeek: variant value is recomputed; lastPulledAt is preferred over acquisition timestamps', () => {
  const card = {
    ...weekCard('c001', new Date(WEEK_NOW - CARD_OF_THE_WEEK_WINDOW_MS - 1).toISOString(), 1),
    acquiredAt: WEEK_NOW_ISO,
    lastAcquiredAt: WEEK_NOW_ISO,
    variants: ['foil', 'ghost', 'misprint', 'glitch'],
    key: 'c001:foil+ghost+misprint+glitch',
  };
  const cw = cardOfTheWeek([weekUser('a', [card])]);
  assert.equal(cw, null); // explicit lastPulledAt outside window wins over newer acquisition fields

  const variantCard = { ...card, lastPulledAt: new Date(WEEK_NOW - 1000).toISOString() };
  const variantCw = cardOfTheWeek([weekUser('a', [variantCard])]);
  assert.equal(variantCw.appleSlices, 320000); // common base 1 × 2 × 8 × 200 × 100
});

test('cardOfTheWeek: legacy inventory can fall back to lastAcquiredAt or acquiredAt', () => {
  const card = weekCard('legacy', null, 74);
  delete card.lastPulledAt;
  card.acquiredAt = new Date(WEEK_NOW - 1000).toISOString();
  card.lastAcquiredAt = new Date(WEEK_NOW - 500).toISOString();
  assert.equal(cardOfTheWeek([weekUser('a', [card])]).id, 'legacy');

  const onlyAcquired = weekCard('acquired', null, 74);
  delete onlyAcquired.lastPulledAt;
  onlyAcquired.acquiredAt = new Date(WEEK_NOW - 1000).toISOString();
  onlyAcquired.lastAcquiredAt = null;
  assert.equal(cardOfTheWeek([weekUser('a', [onlyAcquired])]).id, 'acquired');
});

test('cardOfTheWeek: grantCards marks pack pulls and leaderboard recomputes when another pack is opened', () => {
  inventory.grantCards('week-user', 'week-user', [commonCard('week-common')], 'Week User', { packs: 1 });
  const before = getLeaderboard({ now: new Date() });

  inventory.grantCards('week-user', 'week-user', [
    { ...commonCard('week-secret'), rarity: 'secret', appleSlices: 168, baseAppleSlices: 168 },
  ], 'Week User', { packs: 1 });
  const after = getLeaderboard({ now: new Date() });
  assert.notEqual(after.cardOfTheWeek?.id, before.cardOfTheWeek?.id);
  assert.equal(after.cardOfTheWeek?.id, 'week-secret');
  assert.equal(after.cardOfTheWeek?.holder.userId, 'week-user');
});

test.after(() => rmSync(scratch, { recursive: true, force: true }));
