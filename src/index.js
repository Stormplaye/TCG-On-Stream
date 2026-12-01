import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { twitchConfig, rewardConfig, showoffRewardConfig, setPackConfig, tradeConfig, featureFlags, ports } from './config.js';
import { loadTokens } from './twitch/auth.js';
import { getSelf, createEventSubSubscription } from './twitch/helix.js';
import { EventSubClient } from './twitch/eventsub.js';
import { ensureReward, ensureShowoffReward, ensureSetPackReward } from './twitch/rewards.js';
import { processRedemption } from './redemption.js';
import { processShowoff } from './showoff.js';
import { processTradeCommand, isTradeCommand } from './trade.js';
import { createSerialQueue } from './queue.js';
import { createOverlayServer } from './server.js';
import { log } from './log.js';

const REDEMPTION_ADD = 'channel.channel_points_custom_reward_redemption.add';
const CHAT_MESSAGE = 'channel.chat.message';
const PACK_QUEUE_DISPLAY_MS = 8000; // overlay renderPack clear delay
const SHOWOFF_QUEUE_DISPLAY_MS = 8000; // same renderPack window + Show Off stats
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const { broadcasterId: envBroadcaster } = twitchConfig();

  // Resolve broadcaster id: env -> stored token -> /users
  const stored = loadTokens();
  let broadcasterId = envBroadcaster ?? stored?.broadcaster_id ?? null;
  if (!broadcasterId) {
    const self = await getSelf();
    broadcasterId = self?.id ?? null;
  }
  if (!broadcasterId) throw new Error('Could not determine broadcaster id. Run `npm run auth`.');

  // Create/reuse custom rewards owned by this app.
  const packReward = await ensureReward(broadcasterId);
  const showoffReward = await ensureShowoffReward(broadcasterId);
  const setPackReward = await ensureSetPackReward(broadcasterId);
  log.info(`Pack reward "${packReward.title}" id=${packReward.id} cost=${packReward.cost ?? rewardConfig.cost}`);
  log.info(`Show Off reward "${showoffReward.title}" id=${showoffReward.id} cost=${showoffReward.cost ?? showoffRewardConfig.cost}`);
  log.info(`Set Pack reward "${setPackReward.title}" id=${setPackReward.id} set="${setPackConfig.setPrefix}"`);

  // Overlay server
  const overlay = createOverlayServer({
    port: ports.overlayPort,
    overlayDir: join(__dirname, '..', 'overlay'),
  });
  await overlay.listen();
  log.info(`Overlay: http://localhost:${ports.overlayPort}/overlay`);
  log.info(`Top Collection leaderboard: http://localhost:${ports.overlayPort}/leaderboard`);

  // Serialize pack openings so concurrent redeems don't interrupt overlay/inventory/chat.
  const packOpeningQueue = createSerialQueue();

  // EventSub over WebSocket
  const es = new EventSubClient({
    onNotification: async (payload) => {
      const subType = payload.subscription?.type;
      const event = payload.event ?? {};

      // Chat-command trading (`!trade ...`). Runs on the SAME serial queue as pack
      // openings so inventory mutations never race. Requires `user:read:chat`.
      if (subType === CHAT_MESSAGE) {
        const text =
          event.message?.text ??
          (typeof event.message === 'string' ? event.message : '') ??
          event.text ??
          '';
        if (!tradeConfig.enabled || !isTradeCommand(text, tradeConfig.command)) return;
        const actor = {
          id: event.chatter_user_id,
          login: event.chatter_user_login ?? null,
          name: event.chatter_user_name ?? event.chatter_user_login ?? null,
        };
        if (!actor.id) return;
        await packOpeningQueue.add(() =>
          processTradeCommand(actor, text, {
            broadcasterId,
            chatSenderId: featureFlags.chatSenderId ?? broadcasterId,
            messageId: event.message_id ?? null,
            emit: overlay.broadcast,
          }).catch((e) => log.error('trade command failed', e.message))
        );
        return;
      }

      if (subType !== REDEMPTION_ADD) return;
      const rewardId = event.reward?.id;

      // One subscription for channel-points redemptions; route by reward id. Ignore unrelated rewards.
      if (rewardId === packReward.id) {
        await packOpeningQueue.add(async () => {
          await processRedemption(event, {
            broadcasterId,
            rewardId: packReward.id,
            emit: overlay.broadcast,
          });
          // Keep each pack visible for its full render/clear window before next queued redeem.
          await delay(PACK_QUEUE_DISPLAY_MS);
        });
      } else if (rewardId === setPackReward.id) {
        // Third, separate redeem: same pack rules, restricted to one set (first 3 letters of card id).
        await packOpeningQueue.add(async () => {
          await processRedemption(event, {
            broadcasterId,
            rewardId: setPackReward.id,
            emit: overlay.broadcast,
            setPrefix: setPackConfig.setPrefix,
          });
          await delay(PACK_QUEUE_DISPLAY_MS);
        });
      } else if (rewardId === showoffReward.id) {
        // Same serial queue as packs: Show Off and packs cannot interrupt each other.
        await packOpeningQueue.add(async () => {
          await processShowoff(event, {
            broadcasterId,
            rewardId: showoffReward.id,
            emit: overlay.broadcast,
          });
          await delay(SHOWOFF_QUEUE_DISPLAY_MS);
        });
      }
    },
    onRevocation: async (payload) => {
      log.warn('subscription revoked', JSON.stringify(payload.subscription ?? payload));
    },
  });

  const sessionId = await es.start();
  // No reward_id filter: receive both Open a Pack + Showoff; route in handler. Unrelated rewards ignored.
  await createEventSubSubscription({
    type: REDEMPTION_ADD,
    version: '1',
    condition: { broadcaster_user_id: broadcasterId },
    sessionId,
  });

  // Chat-command trading: listen to channel chat for `!trade` commands.
  // Needs `user:read:chat` scope (re-run `npm run auth`); announcements need `user:write:chat`.
  if (tradeConfig.enabled) {
    try {
      await createEventSubSubscription({
        type: CHAT_MESSAGE,
        version: '1',
        condition: { broadcaster_user_id: broadcasterId, user_id: broadcasterId },
        sessionId,
      });
      log.info(`Chat-command trading enabled: "${tradeConfig.command} @user GIVE for WANT" ...`);
    } catch (e) {
      log.warn(
        'could not subscribe to channel.chat.message (trading disabled). ' +
          'Needs `user:read:chat` scope on the broadcaster token: add `user:read:chat` to TWITCH_SCOPES in .env ' +
          '(or your shell env), re-run `npm run auth`, restart. ' +
          'Also: `user_id` must match the token user, and that user must not be banned from chat / suspended. ' +
          'Use TRADE_ENABLED=false to silence.',
        e.message
      );
    }
  }

  log.info('Listening for Open Pack + Show Off channel-point redemptions. Press Ctrl+C to stop.');
}

main().catch((err) => {
  log.error(err.message ?? err);
  process.exit(1);
});
