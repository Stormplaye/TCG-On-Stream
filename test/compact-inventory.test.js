import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolate inventory in a scratch dir BEFORE importing config/inventory.
const scratch = mkdtempSync(join(tmpdir(), 'compact-inv-test-'));
process.env.DATA_DIR = scratch;
process.env.PACK_SIZE = '5';

const { compactInventory, getAllInventories, grantCards } = await import('../src/inventory.js');
const { paths } = await import('../src/config.js');

test.after(() => rmSync(scratch, { recursive: true, force: true }));

function seed(file) {
  writeFileSync(paths.inventoryFile, JSON.stringify(file));
}

const strip = (o) => JSON.parse(JSON.stringify(o));
// order-insensitive deep equality; `undefined` treated as absent
function eq(x, y) {
  if (x === y) return true;
  if (typeof x !== typeof y || x === null || y === null || typeof x !== 'object') return false;
  if (Array.isArray(x) !== Array.isArray(y)) return false;
  if (Array.isArray(x)) return x.length === y.length && x.every((v, i) => eq(v, y[i]));
  const kx = Object.keys(x), ky = Object.keys(y);
  return kx.length === ky.length && kx.every((k) => k in y && eq(x[k], y[k]));
}

test('compactInventory: old bulky every-copy + derived-stats inventory migrates losslessly', () => {
  const base = { id: 'GENc001', name: 'Static Spark', rarity: 'common', set: 'Genesis', type: 'Spell', image: '/art/GENc001.png' };
  seed({
    users: {
      u1: {
        userId: 'u1',
        userLogin: 'alice',
        userName: 'Alice',
        // old bulky: one entry per opened copy + legacy timestamps + redundant fields
        owned: [
          { ...base, foil: true, firstOpenedAt: '2026-01-01T00:00:00.000Z', lastOpenedAt: '2026-01-02T00:00:00.000Z', appleSlices: 2, baseAppleSlices: 1, acquiredAt: '2026-01-01T00:00:00.000Z' },
          { ...base, foil: true, firstOpenedAt: '2026-01-01T00:00:00.000Z', lastOpenedAt: '2026-01-03T00:00:00.000Z', appleSlices: 2, baseAppleSlices: 1, acquiredAt: '2026-01-01T00:00:00.000Z' },
          { ...base, appleSlices: 1, baseAppleSlices: 1, firstOpenedAt: '2026-01-05T00:00:00.000Z' },
        ],
        packsOpened: 2,
        // persisted derived stats that must not be trusted nor kept
        cardsOpened: 999,
        totalAppleSlices: 999,
        uniqueCards: 999,
        mostValuableCard: { id: 'GENc001' },
        cardsById: { bogus: true },
        cardCounts: { bogus: true },
      },
    },
  });

  const before = strip(getAllInventories());
  const origBytes = readFileSync(paths.inventoryFile, 'utf8').length;
  const res = compactInventory();
  const after = strip(getAllInventories());

  assert.ok(eq(before, after), 'recomputed inventory identical before/after');
  assert.equal(res.before, origBytes);
  assert.ok(res.after <= res.before, 'not larger');
  assert.ok(res.after < origBytes, 'slimmer');

  // recomputed facts correct (not the bogus persisted 999s)
  const u1 = after.find((u) => u.userId === 'u1');
  assert.equal(u1.cardsOpened, 3); // 2 foil + 1 normal
  assert.equal(u1.uniqueCards, 2); // GENc001 + GENc001:foil
  assert.equal(u1.totalAppleSlices, 2 + 2 + 1);
  assert.equal(u1.packsOpened, 2);
  assert.equal(u1.owned.find((o) => o.key === 'GENc001:foil').count, 2);
  assert.equal(u1.owned.find((o) => o.key === 'GENc001:foil').lastAcquiredAt, '2026-01-03T00:00:00.000Z');

  // slim file: derived fields not persisted
  const raw = JSON.parse(readFileSync(paths.inventoryFile, 'utf8'));
  const ru1 = raw.users.u1;
  assert.deepEqual(Object.keys(ru1).sort(), ['owned', 'packsOpened', 'userId', 'userLogin', 'userName'].sort());
  for (const o of ru1.owned) {
    for (const drop of ['key', 'baseCardId', 'variant', 'foil', 'ghost', 'misprint', 'glitch', 'appleSlices', 'totalAppleSlices', 'quantity', 'firstOpenedAt', 'lastOpenedAt', 'firstAcquiredAt']) {
      assert.ok(!(drop in o), `owned must not persist ${drop}`);
    }
    assert.ok('baseAppleSlices' in o, 'baseAppleSlices persisted');
  }
  const normal = ru1.owned.find((o) => !o.variants);
  assert.ok(normal, 'empty variants omitted');
  // `lastAcquiredAt` omitted when identical to `acquiredAt`
  const n = ru1.owned.find((o) => !(o.variants && o.variants.length));
  assert.ok(!('lastAcquiredAt' in n) || n.lastAcquiredAt !== n.acquiredAt);
});

test('slim output keeps working through grantCards (round-trip)', () => {
  const base = { id: 'GENc002', name: 'Tranquil Seas', rarity: 'common', set: 'Genesis', type: 'Spell', image: '/art/GENc002.png' };
  seed({ users: {} });
  grantCards('u2', 'bob', [{ ...base, appleSlices: 1, baseAppleSlices: 1, foil: true, variant: 'foil', variants: ['foil'] }], 'Bob', { packs: 1 });
  const res = compactInventory();
  assert.ok(res.after <= res.before);
  const u = getAllInventories().find((x) => x.userId === 'u2');
  assert.equal(u.owned.length, 1);
  assert.equal(u.owned[0].key, 'GENc002:foil');
  assert.equal(u.owned[0].appleSlices, 2);
  assert.equal(u.totalAppleSlices, 2);
  assert.equal(u.packsOpened, 1);
  // granting again still merges counts on the slim file
  grantCards('u2', 'bob', [{ ...base, appleSlices: 1, baseAppleSlices: 1, foil: true, variant: 'foil', variants: ['foil'] }], 'Bob', { packs: 1 });
  const u2 = getAllInventories().find((x) => x.userId === 'u2');
  assert.equal(u2.owned[0].count, 2);
  assert.equal(u2.packsOpened, 2);
});
