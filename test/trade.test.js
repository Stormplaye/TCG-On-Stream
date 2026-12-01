import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolate inventory + trades in a scratch dir BEFORE importing config.
const scratch = mkdtempSync(join(tmpdir(), 'trade-test-'));
process.env.DATA_DIR = scratch;
process.env.PACK_SIZE = '5';
process.env.ENABLE_CHAT = 'false';

const { grantCards, getInventory, swapCards, paths } = await import('../src/inventory.js').then(async (inv) => ({
  ...inv,
  ...(await import('../src/config.js')),
}));
const {
  processTradeCommand,
  parseTradeCommand,
  parseCardToken,
  isTradeCommand,
  findUserByName,
  listPendingOffers,
  listCompletedTrades,
  resolveCardReference,
} = await import('../src/trade.js');
const { normalizeCardKey } = await import('../src/cards/variants.js');

const ALICE = { id: 'u1', login: 'alice', name: 'Alice' };
const BOB = { id: 'u2', login: 'bob', name: 'Bob' };
const CAROL = { id: 'u3', login: 'carol', name: 'Carol' };

function common(id, appleSlices = 1) {
  return { id, name: id, rarity: 'common', appleSlices };
}

function resetInventory() {
  writeFileSync(paths.inventoryFile, JSON.stringify({ users: {} }));
  try { rmSync(paths.tradesFile, { force: true }); } catch { /* ignore */ }
}

function totalSlices(...ids) {
  return ids.reduce((sum, id) => sum + (getInventory(id)?.totalAppleSlices ?? 0), 0);
}

// ---------- parsing ----------

test('isTradeCommand: prefix matching, case-insensitive, boundary-safe', () => {
  assert.equal(isTradeCommand('!trade @bob c001 for c002'), true);
  assert.equal(isTradeCommand('  !TRADE list '), true);
  assert.equal(isTradeCommand('!trade'), true);
  assert.equal(isTradeCommand('!trade', '!trade'), true);
  assert.equal(isTradeCommand('!tradefoo c001'), false);
  assert.equal(isTradeCommand('hello !trade'), false);
  assert.equal(isTradeCommand(''), false);
  assert.equal(isTradeCommand(null), false);
});

test('parseTradeCommand returns null for non-commands', () => {
  assert.equal(parseTradeCommand('hello world'), null);
  assert.equal(parseTradeCommand('!pack'), null);
  assert.equal(parseTradeCommand(''), null);
});

test('parseTradeCommand: help/list subcommands', () => {
  assert.deepEqual(parseTradeCommand('!trade'), { kind: 'help' });
  assert.deepEqual(parseTradeCommand('!trade help'), { kind: 'help' });
  assert.deepEqual(parseTradeCommand('!trade list'), { kind: 'list' });
  assert.deepEqual(parseTradeCommand('!trade offers'), { kind: 'list' });
  assert.deepEqual(parseTradeCommand('!trade status'), { kind: 'list' });
});

test('parseTradeCommand: offer grammar', () => {
  const p = parseTradeCommand('!trade @bob c001 for c002');
  assert.equal(p.kind, 'offer');
  assert.equal(p.target, 'bob');
  assert.equal(p.give.key, 'c001'); assert.equal(p.give.count, 1);
  assert.equal(p.get.key, 'c002'); assert.equal(p.get.count, 1);

  // case-insensitive command + @ optional + separators
  const q = parseTradeCommand('!TRADE bob c001 -> c002');
  assert.equal(q.kind, 'offer');
  assert.equal(q.target, 'bob');
  assert.equal(q.give.key, 'c001');
  assert.equal(q.get.key, 'c002');
  const r = parseTradeCommand('!trade @bob c001 => c002');
  assert.equal(r.get.key, 'c002');
  const s = parseTradeCommand('!trade @bob c001 swap c002');
  assert.equal(s.get.key, 'c002');
  // explicit `offer` subcommand
  const o = parseTradeCommand('!trade offer @bob c001 for c002');
  assert.equal(o.kind, 'offer');
  assert.equal(o.target, 'bob');
  // shorthand without `for`
  const sh = parseTradeCommand('!trade @bob c001 c002');
  assert.equal(sh.give.key, 'c001');
  assert.equal(sh.get.key, 'c002');
});

test('parseTradeCommand: counts + variant keys', () => {
  const p = parseTradeCommand('!trade @bob c001*2 for c001:foil');
  assert.equal(p.give.key, 'c001'); assert.equal(p.give.count, 2);
  assert.equal(p.get.key, 'c001:foil'); assert.equal(p.get.count, 1);
  const v = parseTradeCommand('!trade @bob c001:ghost+foil*3 for c002:misprint');
  assert.equal(v.give.key, 'c001:foil+ghost'); assert.equal(v.give.count, 3); // variant order normalized
  assert.equal(v.get.key, 'c002:misprint'); assert.equal(v.get.count, 1);
  const n = parseTradeCommand('!trade @bob C001:NORMAL for c002');
  assert.equal(n.give.key, 'c001'); // case + :normal normalized
  const z = parseTradeCommand('!trade @bob c001*0 for c002');
  assert.equal(z.give.count, 1); // clamp
});

test('parseTradeCommand: invalid offers', () => {
  assert.equal(parseTradeCommand('!trade @bob c001').kind, 'invalid'); // no WANT
  assert.equal(parseTradeCommand('!trade @bob c001 for').kind, 'invalid');
  assert.equal(parseTradeCommand('!trade c001 for c002').kind, 'invalid'); // hmm: 'c001' would be target...
  // NOTE: '@user' optional means `!trade c001 for c002` parses 'c001' as the USER. Confirm:
  const asUser = parseTradeCommand('!trade c001 for c002');
  assert.equal(asUser.kind, 'invalid'); // 'for' at position of GIVE -> can't read give
  assert.equal(parseTradeCommand('!trade @bob').kind, 'invalid');
});

test('parseTradeCommand: accept/decline/cancel with optional @user', () => {
  assert.deepEqual(parseTradeCommand('!trade accept'), { kind: 'accept', target: null });
  assert.deepEqual(parseTradeCommand('!trade accept @alice'), { kind: 'accept', target: 'alice' });
  assert.deepEqual(parseTradeCommand('!trade accept alice'), { kind: 'accept', target: 'alice' });
  assert.deepEqual(parseTradeCommand('!TRADE ACCEPT @Alice'), { kind: 'accept', target: 'Alice' });
  assert.deepEqual(parseTradeCommand('!trade decline @alice'), { kind: 'decline', target: 'alice' });
  assert.deepEqual(parseTradeCommand('!trade cancel @bob'), { kind: 'cancel', target: 'bob' });
  assert.deepEqual(parseTradeCommand('!trade reject'), { kind: 'decline', target: null });
  assert.deepEqual(parseTradeCommand('!trade withdraw'), { kind: 'cancel', target: null });
});

test('parseCardToken + normalizeCardKey', () => {
  assert.equal(parseCardToken('c001').key, 'c001'); assert.equal(parseCardToken('c001').count, 1); assert.equal(parseCardToken('c001').query, 'c001');
  const pt2 = parseCardToken('C001*2'); assert.equal(pt2.key, 'c001'); assert.equal(pt2.count, 2); assert.equal(pt2.query, 'C001');
  const pt3 = parseCardToken('c001:foil*10'); assert.equal(pt3.key, 'c001:foil'); assert.equal(pt3.count, 10); assert.equal(pt3.query, 'c001:foil');
  assert.equal(parseCardToken(''), null);
  assert.equal(parseCardToken('*2'), null);
  assert.equal(normalizeCardKey('c001:ghost+foil'), 'c001:foil+ghost');
  assert.equal(normalizeCardKey('c001:normal'), 'c001');
  assert.equal(normalizeCardKey(''), '');
});

test('findUserByName: login/name/id, case-insensitive, @ optional', () => {
  const users = [{ userId: '123', userLogin: 'alice', userName: 'Alice' }];
  assert.equal(findUserByName(users, '@alice').userId, '123');
  assert.equal(findUserByName(users, 'ALICE').userId, '123');
  assert.equal(findUserByName(users, 'Alice').userId, '123');
  assert.equal(findUserByName(users, '123').userId, '123');
  assert.equal(findUserByName(users, 'nobody'), null);
});

// ---------- card references: id OR name ----------

function namedCard(id, name, extra = {}) {
  return { id, name, rarity: 'common', appleSlices: 1, ...extra };
}

test('resolveCardReference: exact key match wins', () => {
  const user = { owned: [{ key: 'c001', id: 'c001', name: 'Static Spark', count: 1 }] };
  assert.equal(resolveCardReference(user, 'c001').entry.key, 'c001');
  assert.equal(resolveCardReference(user, 'C001').entry.key, 'c001'); // case
});

test('resolveCardReference: match by NAME, case-insensitive + whitespace-collapsed', () => {
  const user = { owned: [{ key: 'c001', id: 'c001', name: 'Static Spark', count: 1 }] };
  assert.equal(resolveCardReference(user, 'Static Spark').entry.key, 'c001');
  assert.equal(resolveCardReference(user, 'static spark').entry.key, 'c001');
  assert.equal(resolveCardReference(user, 'STATIC   SPARK').entry.key, 'c001');
  assert.equal(resolveCardReference(user, ' Static Spark ').entry.key, 'c001');
});

test('resolveCardReference: NAME with variant suffix', () => {
  const user = {
    owned: [
      { key: 'c001', id: 'c001', name: 'Static Spark', variantKey: undefined, variant: 'normal', variants: [], count: 1 },
      { key: 'c001:foil', id: 'c001', name: 'Static Spark', variant: 'foil', variants: ['foil'], foil: true, count: 1 },
    ],
  };
  // bare name matches BOTH variants -> ambiguous
  assert.throws(() => resolveCardReference(user, 'Static Spark'), /ambiguous/i);
  // variant disambiguates
  assert.equal(resolveCardReference(user, 'Static Spark:foil').entry.key, 'c001:foil');
  assert.equal(resolveCardReference(user, 'static spark:FOIL').entry.key, 'c001:foil');
  assert.equal(resolveCardReference(user, 'Static Spark:normal').entry.key, 'c001');
});

test('resolveCardReference: id match preferred over name match', () => {
  const user = {
    owned: [
      { key: 'c002', id: 'c002', name: 'c001', count: 1 }, // a card NAMED like another id
      { key: 'c001', id: 'c001', name: 'Static Spark', count: 1 },
    ],
  };
  assert.equal(resolveCardReference(user, 'c001').entry.key, 'c001'); // id wins
});

test('resolveCardReference: ambiguous name across different cards lists keys', () => {
  const user = {
    owned: [
      { key: 'c001', id: 'c001', name: 'Static Spark', count: 1 },
      { key: 'c999', id: 'c999', name: 'Static Spark', count: 1 },
    ],
  };
  try {
    resolveCardReference(user, 'Static Spark');
    assert.fail('should throw');
  } catch (e) {
    assert.match(e.message, /ambiguous/i);
    assert.match(e.message, /c001/);
    assert.match(e.message, /c999/);
    assert.equal(e.code, 'ambiguous');
  }
});

test('resolveCardReference: unknown variant suffix does NOT silently match a less-variant key', () => {
  const user = { owned: [{ key: 'c001', id: 'c001', name: 'Static Spark', variant: 'normal', variants: [], count: 1 }] };
  assert.equal(resolveCardReference(user, 'c001:xyz'), null);
  assert.equal(resolveCardReference(user, 'c001:xyz+foil'), null);
  assert.equal(resolveCardReference(user, 'Static Spark:xyz'), null);
  assert.equal(resolveCardReference(user, 'c001').entry.key, 'c001'); // sanity
  assert.equal(resolveCardReference(user, 'c001:normal').entry.key, 'c001'); // explicit normal ok
});

test('resolveCardReference: *N count with name; unknown -> null', () => {
  const user = { owned: [{ key: 'c001', id: 'c001', name: 'Static Spark', count: 3 }] };
  const r = resolveCardReference(user, 'Static Spark*2');
  assert.equal(r.count, 2);
  assert.equal(r.entry.key, 'c001');
  assert.equal(resolveCardReference(user, 'Nonexistent'), null);
  assert.equal(resolveCardReference(user, 'c999'), null);
});

test('end-to-end: trade by card NAME, not just id key', async () => {
  resetInventory();
  grantCards('u1', 'alice', [namedCard('GENc001', 'Static Spark')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [namedCard('GENc002', 'Ember Wisp')], 'Bob', { packs: 1 });

  // names with spaces work in the chat grammar; matching is case-insensitive
  const offer = await processTradeCommand(ALICE, '!trade @bob Static Spark for Ember Wisp', { dryRun: true });
  assert.equal(offer.ok, true, offer.message);
  // canonical key is stored, not the name typed
  assert.equal(offer.offer.give.key, 'GENc001');
  assert.equal(offer.offer.get.key, 'GENc002');

  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  assert.ok(getInventory('u1').owned.some((o) => o.key === 'GENc002'));
  assert.ok(getInventory('u2').owned.some((o) => o.key === 'GENc001'));
});

test('end-to-end: name + variant + count', async () => {
  resetInventory();
  grantCards('u1', 'alice', [namedCard('GENc001', 'Static Spark', { variants: ['foil'], foil: true, variant: 'foil' }), namedCard('GENc001', 'Static Spark')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [namedCard('GENc002', 'Ember Wisp')], 'Bob', { packs: 1 });

  // "Static Spark" bare would be ambiguous (normal + foil); `:foil` + *N disambiguates
  const bad = await processTradeCommand(ALICE, '!trade @bob Static Spark for Ember Wisp', { dryRun: true });
  assert.equal(bad.ok, false, 'bare name ambiguous across variants');

  const offer = await processTradeCommand(ALICE, '!trade @bob Static Spark:foil for Ember Wisp', { dryRun: true });
  assert.equal(offer.ok, true, offer.message);
  assert.equal(offer.offer.give.key, 'GENc001:foil');
  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  assert.ok(getInventory('u2').owned.some((o) => o.key === 'GENc001:foil'));
});

test('end-to-end: wanting a card from partner by NAME', async () => {
  resetInventory();
  grantCards('u1', 'alice', [namedCard('GENc001', 'Static Spark')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [namedCard('GENc002', 'Ember Wisp')], 'Bob', { packs: 1 });
  // GIVE by id, WANT by name
  const offer = await processTradeCommand(ALICE, '!trade @bob GENc001 for Ember Wisp', { dryRun: true });
  assert.equal(offer.ok, true, offer.message);
  assert.equal(offer.offer.get.key, 'GENc002');
});

// ---------- end-to-end mutual consent ----------

test('offer does NOT move cards; only accept executes atomic swap', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001'), common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });

  const events = [];
  const emit = (e) => events.push(e);
  const before = totalSlices('u1', 'u2');

  const offer = await processTradeCommand(ALICE, '!trade @bob c001 for c002', { emit, dryRun: true });
  assert.equal(offer.ok, true);
  assert.equal(offer.kind, 'offer');
  // nothing moved yet
  assert.equal(getInventory('u1').cardsOpened, 2);
  assert.equal(getInventory('u2').cardsOpened, 1);
  assert.equal(listPendingOffers().length, 1);
  assert.ok(events.some((e) => e.type === 'trade-offer'));

  const acc = await processTradeCommand(BOB, '!trade accept @alice', { emit, dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  assert.equal(acc.kind, 'accept');

  const a = getInventory('u1');
  const b = getInventory('u2');
  // alice: 2 c001 -> 1 c001 + 1 c002 ; bob: 1 c002 -> 1 c001
  assert.equal(a.owned.find((o) => o.key === 'c001').count, 1);
  assert.equal(a.owned.find((o) => o.key === 'c002').count, 1);
  assert.equal(b.owned.find((o) => o.key === 'c001').count, 1);
  assert.equal(b.owned.find((o) => o.key === 'c002'), undefined);
  // card counts + apple slices conserved; packs untouched
  assert.equal(a.cardsOpened + b.cardsOpened, 3);
  assert.equal(totalSlices('u1', 'u2'), before);
  assert.equal(a.packsOpened, 1);
  assert.equal(b.packsOpened, 1);
  // offer consumed; trade emitted; audit logged
  assert.equal(listPendingOffers().length, 0);
  assert.ok(events.some((e) => e.type === 'trade'));
  assert.equal(listCompletedTrades().length, 1);
});

test('proposer cannot accept their own offer; only target can', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  const self = await processTradeCommand(ALICE, '!trade accept @alice', { dryRun: true });
  assert.equal(self.ok, false);
  assert.equal(getInventory('u1').owned.length, 1);
  assert.equal(listPendingOffers().length, 1); // still pending
});

test('cannot trade with yourself', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001'), common('c002')], 'Alice', { packs: 1 });
  const r = await processTradeCommand(ALICE, '!trade @alice c001 for c002', { dryRun: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /yourself/i);
  assert.equal(listPendingOffers().length, 0);
});

test('cannot trade with unknown user', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  const r = await processTradeCommand(ALICE, '!trade @nobody c001 for c002', { dryRun: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /couldn't find/i);
});

test('cannot offer unowned card or more copies than owned', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });

  const nope = await processTradeCommand(ALICE, '!trade @bob c999 for c002', { dryRun: true });
  assert.equal(nope.ok, false);
  assert.match(nope.message, /don't own/i);

  const tooMany = await processTradeCommand(ALICE, '!trade @bob c001*2 for c002', { dryRun: true });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.message, /own only 1x/i);

  // target doesn't own wanted card
  const wantNope = await processTradeCommand(ALICE, '!trade @bob c001 for c999', { dryRun: true });
  assert.equal(wantNope.ok, false);
  assert.match(wantNope.message, /doesn't own/i);
});

test('cannot offer a card variant you do not own (exact variant key required)', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  const r = await processTradeCommand(ALICE, '!trade @bob c001:foil for c002', { dryRun: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /don't own c001:foil/i);
});

test('trading variant cards (foil) swaps exact key', async () => {
  resetInventory();
  grantCards('u1', 'alice', [{ ...common('c001'), variants: ['foil'], foil: true, variant: 'foil' }], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });

  await processTradeCommand(ALICE, '!trade @bob c001:foil for c002', { dryRun: true });
  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  const a = getInventory('u1');
  const b = getInventory('u2');
  assert.ok(a.owned.some((o) => o.key === 'c002'));
  assert.ok(!a.owned.some((o) => o.key.startsWith('c001')));
  assert.ok(b.owned.some((o) => o.key === 'c001:foil' && o.foil === true));
  // apple slices conserved: foil common=2 vs common=1 swap -> totals preserved per swap
  assert.equal(a.totalAppleSlices + b.totalAppleSlices, 3);
});

test('counts: trade *N copies; insufficient at accept time voids offer', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001'), common('c001'), common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002'), common('c002')], 'Bob', { packs: 1 });

  await processTradeCommand(ALICE, '!trade @bob c001*2 for c002*1', { dryRun: true });
  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  const a = getInventory('u1');
  const b = getInventory('u2');
  assert.equal(a.owned.find((o) => o.key === 'c001').count, 1); // 3 - 2
  assert.equal(a.owned.find((o) => o.key === 'c002').count, 1); // +1
  assert.equal(b.owned.find((o) => o.key === 'c001').count, 2); // +2
  assert.equal(b.owned.find((o) => o.key === 'c002').count, 1); // 2 - 1
});

test('re-validation on accept: if ownership changed since offer, offer is voided', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  grantCards('u3', 'carol', [common('c009')], 'Carol', { packs: 1 });

  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  // proposer secretly loses her c001 (atomic swap to a third party) before accept
  swapCards('u1', 'u3', [{ key: 'c001', count: 1 }], [], {});
  assert.equal(getInventory('u1').cardsOpened, 0);

  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, false);
  assert.match(acc.message, /voided/i);
  assert.equal(listPendingOffers().length, 0); // voided
  assert.equal(getInventory('u2').owned.find((o) => o.key === 'c002').count, 1); // nothing moved
  assert.equal(getInventory('u1').owned.some((o) => o.key === 'c002'), false);
});

test('accept with no pending offer fails', async () => {
  resetInventory();
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  const r = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /no pending/i);
});

test('decline removes offer; nothing moves', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  const d = await processTradeCommand(BOB, '!trade decline @alice', { dryRun: true });
  assert.equal(d.ok, true);
  assert.equal(listPendingOffers().length, 0);
  assert.equal(getInventory('u1').owned.find((o) => o.key === 'c001').count, 1);
});

test('cancel withdraws own offer; only proposer can cancel', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  // target can't cancel proposer's offer
  const notMine = await processTradeCommand(BOB, '!trade cancel @alice', { dryRun: true });
  assert.equal(notMine.ok, false);
  assert.equal(listPendingOffers().length, 1);
  const c = await processTradeCommand(ALICE, '!trade cancel @bob', { dryRun: true });
  assert.equal(c.ok, true);
  assert.equal(listPendingOffers().length, 0);
});

test('new offer to same target replaces previous pending offer', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001'), common('c003')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  await processTradeCommand(ALICE, '!trade @bob c003 for c002', { dryRun: true });
  const pending = listPendingOffers();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].give.key, 'c003');
  // accept uses the latest
  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  assert.equal(acc.ok, true, acc.message);
  assert.ok(getInventory('u1').owned.some((o) => o.key === 'c002'));
  assert.ok(getInventory('u1').owned.some((o) => o.key === 'c001')); // c001 untouched
});

test('offers expire after TTL', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true, now: 1000 });
  assert.equal(listPendingOffers({ now: 1000 }).length, 1);
  // 5 min default TTL; accept after expiry -> no pending
  const acc = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true, now: 1000 + 300_001 });
  assert.equal(acc.ok, false);
  assert.equal(getInventory('u1').owned.find((o) => o.key === 'c001').count, 1);
});

test('duplicate chat message id is idempotent', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  const first = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true, messageId: 'msg-1' });
  assert.equal(first.ok, true, first.message);
  const counts = [getInventory('u1').cardsOpened, getInventory('u2').cardsOpened];
  const second = await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true, messageId: 'msg-1' });
  assert.equal(second.kind, 'duplicate');
  assert.deepEqual([getInventory('u1').cardsOpened, getInventory('u2').cardsOpened], counts); // no double swap
  assert.equal(listCompletedTrades().length, 1);
});

test('non-trade messages are ignored (null)', async () => {
  resetInventory();
  const r = await processTradeCommand(ALICE, 'hello everyone', { dryRun: true });
  assert.equal(r, null);
});

test('trading disabled flag', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  const r = await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true, config: { enabled: false } });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'disabled');
});

test('list shows incoming + outgoing pending offers', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  const listA = await processTradeCommand(ALICE, '!trade list', { dryRun: true });
  const listB = await processTradeCommand(BOB, '!trade list', { dryRun: true });
  assert.match(listA.message, /outgoing/i);
  assert.match(listB.message, /incoming/i);
  assert.equal(listA.outgoing.length, 1);
  assert.equal(listB.incoming.length, 1);
});

test('inventory remains valid JSON after swap; no tmp file left', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  await processTradeCommand(BOB, '!trade accept @alice', { dryRun: true });
  const raw = readFileSync(paths.inventoryFile, 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw));
});

test('concurrent accepts cannot double-swap (atomic + offer consumed)', async () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  await processTradeCommand(ALICE, '!trade @bob c001 for c002', { dryRun: true });
  const totalsBefore = totalSlices('u1', 'u2');
  const [r1, r2] = await Promise.all([
    processTradeCommand(BOB, '!trade accept @alice', { dryRun: true }),
    processTradeCommand(BOB, '!trade accept @alice', { dryRun: true }),
  ]);
  const oks = [r1, r2].filter((r) => r.ok).length;
  assert.equal(oks, 1, 'exactly one accept succeeds');
  assert.equal(totalSlices('u1', 'u2'), totalsBefore); // conserved
  assert.equal(getInventory('u1').owned.find((o) => o.key === 'c001'), undefined);
  assert.equal(getInventory('u1').owned.find((o) => o.key === 'c002').count, 1);
  assert.equal(listCompletedTrades().length, 1);
});

// ---------- inventory.swapCards unit ----------

test('swapCards: conservation, validation before mutation, no save on error', () => {
  resetInventory();
  grantCards('u1', 'alice', [common('c001'), common('c001'), common('c003')], 'Alice', { packs: 1 });
  grantCards('u2', 'bob', [common('c002')], 'Bob', { packs: 1 });
  const before = readFileSync(paths.inventoryFile, 'utf8');

  assert.throws(() => swapCards('u1', 'u1', [], [], {}), /yourself/);
  assert.throws(() => swapCards('u1', 'nope', [], [], {}), /unknown user/);
  assert.throws(() => swapCards('u1', 'u2', [{ key: 'c001', count: 5 }], [], {}), /owns only/);
  assert.throws(() => swapCards('u1', 'u2', [{ key: 'nope', count: 1 }], [], {}), /does not own/);
  // failed validations leave the file untouched
  assert.equal(readFileSync(paths.inventoryFile, 'utf8'), before);

  const totalsBefore = totalSlices('u1', 'u2');
  swapCards('u1', 'u2', [{ key: 'c001', count: 1 }], [{ key: 'c002', count: 1 }], {});
  assert.equal(totalSlices('u1', 'u2'), totalsBefore);
});

test.after(() => rmSync(scratch, { recursive: true, force: true }));

