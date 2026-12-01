// Offline trade simulation. Scratch DATA_DIR; seeds two viewers; runs a full
// offer -> accept flow through the real processTradeCommand. No Twitch.
//   npm run simulate-trade
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'trade-sim-'));
process.env.DATA_DIR = scratch;
process.env.ENABLE_CHAT = 'false';

const { grantCards, getInventory } = await import('./inventory.js');
const { processTradeCommand, listPendingOffers, listCompletedTrades } = await import('./trade.js');

const common = (id, name) => ({ id, name, rarity: 'common', appleSlices: 1 });

// Two viewers with cards.
grantCards('111', 'alice', [common('GENc001', 'Static Spark'), common('GENc001', 'Static Spark')], 'Alice', { packs: 1 });
grantCards('222', 'bob', [common('GENc002', 'Ember Wisp')], 'Bob', { packs: 1 });

const alice = { id: '111', login: 'alice', name: 'Alice' };
const bob = { id: '222', login: 'bob', name: 'Bob' };
const events = [];
const emit = (e) => events.push(e);

const total = () => ['111', '222'].reduce((s, id) => s + (getInventory(id)?.totalAppleSlices ?? 0), 0);

console.log('scratch DATA_DIR:', scratch);
console.log('\n-- starting inventories --');
console.log('Alice:', summary('111'), ' Bob:', summary('222'), ' total slices:', total());

console.log('\n-- offer --');
const offer = await processTradeCommand(alice, '!trade @bob GENc001 for GENc002', { emit, dryRun: true });
console.log(offer.message);
console.log('pending offers:', listPendingOffers().length, '| cards moved?', total() === 3 ? 'no' : 'YES?!');

console.log('\n-- accept --');
const acc = await processTradeCommand(bob, '!trade accept @alice', { emit, dryRun: true });
console.log(acc.message ?? acc);

console.log('\n-- resulting inventories --');
console.log('Alice:', summary('111'), ' Bob:', summary('222'), ' total slices:', total());
console.log('pending offers:', listPendingOffers().length, '| completed trades:', listCompletedTrades().length);
console.log('\nemitted events:', events.map((e) => e.type).join(', '));

rmSync(scratch, { recursive: true, force: true });

function summary(id) {
  const inv = getInventory(id);
  return `${inv?.owned?.map((o) => `${o.key}x${o.count}`).join(' ') || 'empty'} (${inv?.totalAppleSlices ?? 0} slices)`;
}
