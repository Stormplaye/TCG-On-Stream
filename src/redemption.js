import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, packConfig, featureFlags } from './config.js';
import { loadCardPool, filterPoolByPrefix } from './cards/pool.js';
import { buildPack } from './cards/pack.js';
import { appleSlicesForCard, packAppleSlices } from './cards/value.js';
import { variantKey } from './cards/variants.js';
import { grantCards } from './inventory.js';
import { updateRedemptionStatus, sendChatMessage } from './twitch/helix.js';
import { log } from './log.js';

function loadProcessed() {
  if (!existsSync(paths.processedFile)) return new Set();
  try {
    return new Set(JSON.parse(readFileSync(paths.processedFile, 'utf8')));
  } catch {
    return new Set();
  }
}

function markProcessed(set, id) {
  set.add(id);
  mkdirSync(dirname(paths.processedFile), { recursive: true });
  writeFileSync(paths.processedFile, JSON.stringify([...set], null, 2));
}

// Core handler for a `channel.channel_points_custom_reward_redemption.add` event.
// - idempotent on redemption id (Twitch can retry)
// - on success: grant random pack, notify overlay, optional chat, FULFILLED
// - on error: CANCELED (refund the viewer's points)
// - opts.dryRun skips Twitch API calls (offline testing) but still opens packs + emits
export async function processRedemption(event, opts = {}) {
  const { broadcasterId, rewardId, emit, dryRun = false } = opts;
  const redemptionId = event.id;
  const userId = event.user_id;
  const userLogin = event.user_login ?? event.user_name ?? 'viewer';
  const effectiveBroadcaster = broadcasterId ?? event.broadcaster_user_id;
  const effectiveRewardId = rewardId ?? event.reward?.id;

  const processed = loadProcessed();
  if (processed.has(redemptionId)) {
    log.warn('duplicate redemption ignored', redemptionId);
    return;
  }

  try {
    const pool = loadCardPool();
    // Third redeem ("set pack"): restrict the pool to one set. All regular pack rules
    // (size, rarity weights, premium guarantee, foil/ghost/misprint, no in-pack duplicates)
    // apply as normal, just on the filtered pool. `setPrefix` = first 3 letters of card id.
    const effectivePool = opts.setPrefix ? filterPoolByPrefix(pool, opts.setPrefix) : pool;
    const pack = buildPack(effectivePool, packConfig);
    const displayName = event.user_name ?? userLogin;
    // count a pack only if it actually opened (non-empty; PACK_SIZE=0 grants nothing)
    const user = grantCards(userId, userLogin, pack, displayName, { packs: pack.length > 0 ? 1 : 0 });

    emit?.({
      type: 'pack',
      redemptionId,
      user: { id: userId, login: userLogin, name: displayName },
      reward: event.reward ?? null,
      setPrefix: opts.setPrefix ?? null,
      cards: pack,
      packAppleSlices: packAppleSlices(pack),
      totalOwned: user.cardsOpened ?? user.owned?.length ?? 0,
      cardsOpened: user.cardsOpened ?? user.owned?.length ?? 0,
      packsOpened: user.packsOpened ?? 0,
      totalAppleSlices: user.totalAppleSlices ?? 0,
      uniqueCards: user.uniqueCards ?? 0,
      mostValuableCard: user.mostValuableCard ?? null,
    });

    if (featureFlags.enableChat && !dryRun && effectiveBroadcaster) {
      // Abbreviated chat; overlay payload above remains unchanged/full.
      const top = topCard(pack);
      const message = `${event.user_name ?? userLogin} opened a pack; top: ${top.name} (${variantKey(top)}, ${appleSlicesForCard(top)} slices).`;
      await sendChatMessage({
        broadcasterId: effectiveBroadcaster,
        senderId: featureFlags.chatSenderId ?? effectiveBroadcaster,
        message,
      }).catch((e) => log.error('chat announce failed', e.message));
    }

    if (!dryRun) {
      await settle(effectiveBroadcaster, effectiveRewardId, redemptionId, 'FULFILLED');
    }
    markProcessed(processed, redemptionId);
  } catch (err) {
    log.error('redemption failed; refunding', redemptionId, err.message);
    if (!dryRun) {
      await settle(effectiveBroadcaster, effectiveRewardId, redemptionId, 'CANCELED').catch((e) =>
        log.error('refund failed', e.message)
      );
    }
    emit?.({ type: 'error', redemptionId, message: err.message });
    markProcessed(processed, redemptionId); // avoid double-refund on Twitch retry
  }
}

function topCard(cards) {
  return [...(cards ?? [])].sort((a, b) => appleSlicesForCard(b) - appleSlicesForCard(a))[0] ?? { name: 'no card', variant: 'normal', appleSlices: 0 };
}

async function settle(broadcasterId, rewardId, redemptionId, status) {
  if (!broadcasterId || !rewardId) {
    log.warn('cannot settle redemption without ids', { broadcasterId, rewardId });
    return;
  }
  await updateRedemptionStatus({ broadcasterId, rewardId, redemptionId, status });
}
