import { processRedemption } from './redemption.js';
import { getInventory } from './inventory.js';

// Offline test: inject a fake redemption through the same handler, no Twitch needed.
// Run `npm run simulate`. Uses data/cards.json; writes to data/inventory.json.
const event = {
  id: `sim-${Date.now()}`,
  broadcaster_user_id: '12345',
  broadcaster_user_login: 'streamer',
  broadcaster_user_name: 'Streamer',
  user_id: '99999',
  user_login: 'testviewer',
  user_name: 'TestViewer',
  user_input: '',
  status: 'unfulfilled',
  redeemed_at: new Date().toISOString(),
  reward: { id: 'sim-reward', title: 'Open a Pack', cost: 1000, prompt: 'simulated' },
};

const emit = (e) => console.log('\n[emit]', JSON.stringify(e, null, 2));

await processRedemption(event, {
  broadcasterId: event.broadcaster_user_id,
  rewardId: event.reward.id,
  emit,
  dryRun: true,
});

const inv = getInventory(event.user_id);
console.log('\nInventory for', event.user_login);
console.log('cards opened total:', inv?.cardsOpened ?? inv?.owned?.length ?? 0);
console.log('unique cards:', inv?.uniqueCards ?? 0);
console.log('total apple slices:', inv?.totalAppleSlices ?? 0);
console.log('most valuable card:', JSON.stringify(inv?.mostValuableCard ?? null, null, 2));
