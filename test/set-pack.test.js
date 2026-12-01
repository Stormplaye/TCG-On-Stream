import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'setpack-test-'));
process.env.DATA_DIR = scratch;
process.env.CARDS_FILE = join(repoRoot, 'data', 'cards.json');
process.env.PACK_SIZE = '5';
process.env.ENABLE_CHAT = 'false';

const pool = await import('../src/cards/pool.js');
const rewards = await import('../src/twitch/rewards.js');
const { processRedemption } = await import('../src/redemption.js');

const { cardIdPrefix, normalizeSetPrefix, filterPoolByPrefix, loadCardPool, ID_PREFIX_LENGTH } = pool;

test('ID_PREFIX_LENGTH is 3', () => assert.equal(ID_PREFIX_LENGTH, 3));

test('cardIdPrefix = first 3 letters of card id (not card.set)', () => {
  assert.equal(cardIdPrefix({ id: 'GENc001', set: 'Genesis' }), 'GEN');
  assert.equal(cardIdPrefix({ id: 'genl001' }), 'GEN');
  assert.equal(cardIdPrefix({ id: 'ABCd002', set: 'Whatever' }), 'ABC');
  assert.equal(cardIdPrefix({ id: 'XY' }), 'XY');
});

test('normalizeSetPrefix trims, uppercases, caps at 3 letters', () => {
  assert.equal(normalizeSetPrefix('gen'), 'GEN');
  assert.equal(normalizeSetPrefix('GENESIS'), 'GEN');
  assert.equal(normalizeSetPrefix(' GEN '), 'GEN');
  assert.equal(normalizeSetPrefix(''), '');
  assert.equal(normalizeSetPrefix(undefined), '');
});

test('filterPoolByPrefix keeps only matching set; unknown prefix -> empty', () => {
  const p = loadCardPool();
  const gen = filterPoolByPrefix(p, 'GEN');
  assert.ok(gen.length > 0);
  assert.ok(gen.every((c) => cardIdPrefix(c) === 'GEN'));
  assert.equal(filterPoolByPrefix(p, 'gen').length, gen.length);
  assert.equal(filterPoolByPrefix(p, 'NOPE').length, 0);
  assert.equal(filterPoolByPrefix(p, '').length, 0);
});

test('set pack opens a full pack containing ONLY cards from the chosen set', async () => {
  const setPrefix = 'GEN';
  const events = [];
  await processRedemption(
    { id: 'sp1', broadcaster_user_id: '1', user_id: 'u1', user_login: 'alice', user_name: 'Alice', reward: { id: 'set-reward', title: 'Set Pack', cost: 500 } },
    { broadcasterId: '1', rewardId: 'set-reward', emit: (e) => events.push(e), dryRun: true, setPrefix }
  );

  const packEvent = events.find((e) => e.type === 'pack');
  assert.ok(packEvent, 'pack event emitted');
  assert.equal(packEvent.setPrefix, 'GEN');
  assert.equal(packEvent.cards.length, 5); // PACK_SIZE
  assert.ok(packEvent.cards.every((c) => cardIdPrefix(c) === 'GEN'), 'every card is from the GEN set');
  // all regular rules still apply: at least one foil in every pack
  assert.ok(packEvent.cards.some((c) => (c.variants ?? []).includes('foil') || c.foil === true), 'foil guaranteed');
  // no duplicate base ids in-pack (pool big enough)
  assert.equal(new Set(packEvent.cards.map((c) => c.id)).size, packEvent.cards.length);
  // canonical apple-slice value stamped
  assert.ok(packEvent.cards.every((c) => typeof c.appleSlices === 'number'));
  assert.equal(packEvent.packsOpened, 1);
});

test('regular pack (no setPrefix) still draws from the full pool', async () => {
  const events = [];
  await processRedemption(
    { id: 'n1', broadcaster_user_id: '1', user_id: 'u9', user_login: 'x', user_name: 'X', reward: { id: 'open-pack', title: 'Open Pack', cost: 500 } },
    { broadcasterId: '1', rewardId: 'open-pack', emit: (e) => events.push(e), dryRun: true }
  );
  const packEvent = events.find((e) => e.type === 'pack');
  assert.equal(packEvent.setPrefix, null);
  assert.equal(packEvent.cards.length, 5);
});

test('set pack with unknown set is refunded (error event, no pack)', async () => {
  const events = [];
  await processRedemption(
    { id: 'sp2', broadcaster_user_id: '1', user_id: 'u2', user_login: 'bob', user_name: 'Bob', reward: { id: 'set-reward', title: 'Set Pack', cost: 500 } },
    { broadcasterId: '1', rewardId: 'set-reward', emit: (e) => events.push(e), dryRun: true, setPrefix: 'NOPE' }
  );
  assert.ok(!events.some((e) => e.type === 'pack'), 'no pack opened');
  assert.ok(events.some((e) => e.type === 'error'), 'error event emitted (would CANCELED/refund)');
});

test('formatRewardPrompt supports {set}/{prefix} + {cardCount}/{packSize}', () => {
  const t = rewards.formatRewardPrompt('{packSize}-card {set} pack; {cardCount} cards; {prefix}', { set: 'GEN', cardCount: 16 });
  assert.match(t, /5-card GEN pack/);
  assert.match(t, /16 cards/);
  assert.match(t, /GEN$/);
});

test.after(() => rmSync(scratch, { recursive: true, force: true }));
