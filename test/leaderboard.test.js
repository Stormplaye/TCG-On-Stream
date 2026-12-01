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
const { getLeaderboard, buildLeaderboard } = await import('../src/leaderboard.js');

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

test.after(() => rmSync(scratch, { recursive: true, force: true }));
