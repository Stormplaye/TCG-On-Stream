import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, featureFlags } from './config.js';
import { getCollectionSummary } from './inventory.js';
import { appleSlicesForCard } from './cards/value.js';
import { variantKey, cardKey } from './cards/variants.js';
import { loadCardPool } from './cards/pool.js';
import { updateRedemptionStatus, sendChatMessage } from './twitch/helix.js';
import { log } from './log.js';

// Showoff channel-points redemption. Does NOT open packs or mutate inventory.
// Shows 5 most valuable card instances + collection value + cards opened.
export async function processShowoff(event, opts = {}) {
  const { broadcasterId, rewardId, emit, dryRun = false } = opts;
  const redemptionId = event.id;
  const userId = event.user_id;
  const userLogin = event.user_login ?? event.user_name ?? 'viewer';
  const effectiveBroadcaster = broadcasterId ?? event.broadcaster_user_id;
  const effectiveRewardId = rewardId ?? event.reward?.id;

  const processed = loadProcessed();
  if (processed.has(redemptionId)) {
    log.warn('duplicate showoff ignored', redemptionId);
    return;
  }

  try {
    const payload = buildShowoffPayload(event, { emit });
    emit?.(payload);

    if (featureFlags.enableChat && !dryRun && effectiveBroadcaster) {
      const top = payload.topFiveCards
        .map((c, i) => `${i + 1}. ${c.name} (${variantKey(c)}, ${appleSlicesForCard(c)} slices${c.count > 1 ? ` x${c.count}` : ''})`)
        .join(', ');
      await sendChatMessage({
        broadcasterId: effectiveBroadcaster,
        senderId: featureFlags.chatSenderId ?? effectiveBroadcaster,
        message: `SHOWOFF ${event.user_name ?? userLogin}: ${payload.cardsOpened} cards opened, ${payload.totalAppleSlices} apple slices total. Top: ${top || 'no cards yet'}`,
      }).catch((e) => log.error('showoff chat failed', e.message));
    }

    if (!dryRun) {
      await settle(effectiveBroadcaster, effectiveRewardId, redemptionId, 'FULFILLED');
    }
    markProcessed(processed, redemptionId);
  } catch (err) {
    log.error('showoff failed; refunding', redemptionId, err.message);
    if (!dryRun) {
      await settle(effectiveBroadcaster, effectiveRewardId, redemptionId, 'CANCELED').catch((e) =>
        log.error('refund failed', e.message)
      );
    }
    emit?.({ type: 'error', redemptionId, message: err.message });
    markProcessed(processed, redemptionId);
  }
}

export function buildShowoffPayload(event, _opts = {}) {
  const userId = event.user_id;
  const userLogin = event.user_login ?? event.user_name ?? 'viewer';
  const collection = getCollectionSummary(userId);
  const topFiveCards = topFiveMostValuable(collection.owned ?? []);

  return {
    type: 'showoff',
    redemptionId: event.id ?? `showoff-${Date.now()}`,
    user: { id: userId, login: userLogin, name: event.user_name ?? userLogin },
    reward: event.reward ?? null,
    userLogin: collection.userLogin ?? userLogin,
    // 5 most valuable card instances (per-copy appleSlices, not count-weighted total)
    topFiveCards,
    mostValuableCard: collection.mostValuableCard ?? topFiveCards[0] ?? null,
    // collection value in apple slices = sum(count * appleSlices)
    totalAppleSlices: collection.totalAppleSlices ?? 0,
    collectionValueAppleSlices: collection.totalAppleSlices ?? 0,
    valueAppleSlices: collection.totalAppleSlices ?? 0,
    // number opened = total copies, duplicates count
    cardsOpened: collection.cardsOpened ?? 0,
    totalOwned: collection.totalOwned ?? collection.cardsOpened ?? 0,
    uniqueCards: collection.uniqueCards ?? 0,
    hasCards: (collection.cardsOpened ?? 0) > 0,
    // Individual card counter: distinct card instances, including variants + stacks.
    variantInstancesCollected: countCardInstancesCollected(collection.owned ?? []),
    variantInstancesPossible: safePoolSize() * ALL_VARIANT_COMBINATIONS.length,
  };
}

// Foil=2x, ghost=8x, misprint=200x; 3 independent variants => 2^3=8 combos/card + normal? 
// `ALL_VARIANT_COMBINATIONS` below is all 8 including normal. `apply` no. 
export const ALL_VARIANT_COMBINATIONS = [
  'normal',
  'foil',
  'ghost',
  'misprint',
  'foil+ghost',
  'foil+misprint',
  'ghost+misprint',
  'foil+ghost+misprint',
];

// Distinct cardKey instances owned. Same id only counts separately if full variant set differs.
export function countCardInstancesCollected(owned) {
  return new Set((owned ?? []).filter((c) => (c.count ?? 1) > 0).map((c) => cardKey(c))).size;
}

function safePoolSize() {
  try { return loadCardPool().length; } catch { return 0; }
}

export function topFiveMostValuable(cards) {
  return [...(cards ?? [])]
    .map((card) => ({ ...card, appleSlices: appleSlicesForCard(card) }))
    .sort((a, b) => {
      const diff = appleSlicesForCard(b) - appleSlicesForCard(a);
      if (diff !== 0) return diff;
      // tie -> earliest first acquired
      return String(a.acquiredAt ?? '').localeCompare(String(b.acquiredAt ?? '')) || String(a.key ?? '').localeCompare(String(b.key ?? ''));
    })
    .slice(0, 5);
}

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

async function settle(broadcasterId, rewardId, redemptionId, status) {
  if (!broadcasterId || !rewardId) {
    log.warn('cannot settle redemption without ids', { broadcasterId, rewardId });
    return;
  }
  await updateRedemptionStatus({ broadcasterId, rewardId, redemptionId, status });
}
