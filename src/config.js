import { loadDotEnv } from './env.js';

loadDotEnv();

const bool = (name, fallback) => {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
};

const int = (name, fallback) => {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

const str = (name, fallback) => {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
};

// Read Twitch credentials lazily so offline commands (e.g. `npm run simulate`) work.
export function twitchConfig() {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientId) {
    throw new Error('Missing TWITCH_CLIENT_ID. Copy .env.example to .env and fill it in.');
  }
  if (!clientSecret) {
    throw new Error('Missing TWITCH_CLIENT_SECRET. Copy .env.example to .env and fill it in.');
  }
  return {
    clientId,
    clientSecret,
    broadcasterId: str('TWITCH_BROADCASTER_ID', undefined),
  };
}

// `user:read:chat` is needed to read Twitch chat for `!trade` commands (channel.chat.message);
// `user:write:chat` is needed to announce trades when ENABLE_CHAT=true.
export const scopes = str('TWITCH_SCOPES', 'channel:manage:redemptions user:write:chat user:read:chat')
  .split(/\s+/)
  .filter(Boolean);

const dataDir = str('DATA_DIR', 'data');

export const paths = {
  dataDir,
  tokensFile: `${dataDir}/tokens.json`,
  inventoryFile: `${dataDir}/inventory.json`,
  processedFile: `${dataDir}/processed.json`,
  tradesFile: `${dataDir}/trades.json`,
  rewardFile: `${dataDir}/reward.json`,
  showoffRewardFile: `${dataDir}/showoff-reward.json`,
  setPackRewardFile: `${dataDir}/set-pack-reward.json`,
  cardsFile: str('CARDS_FILE', `${dataDir}/cards.json`),
};

export const rewardConfig = {
  title: str('REWARD_TITLE', 'Open Pack'),
  cost: int('REWARD_COST', 500), // Twitch channel-points cost; apple slices are collection value
  prompt: str('REWARD_PROMPT', 'Open {packSize}-card pack. Collect {cardCount} base cards. Variants can stack: foil, ghost, misprint, glitch.'),
};

export const showoffRewardConfig = {
  title: str('SHOWOFF_REWARD_TITLE', 'Show Off'),
  cost: int('SHOWOFF_REWARD_COST', 20),
  prompt: str('SHOWOFF_REWARD_PROMPT', 'Spend channel points to show your 5 most valuable cards and collection stats!'),
};

// Third, separate redeem: open a pack containing ONLY cards from one set.
// Set is identified by the first 3 letters of each card id (e.g. GENc001 -> 'GEN'), NOT card.set.
// Change `setPackPrefix` manually to switch which set; restart after editing .env.
export const setPackRewardConfig = {
  title: str('SET_REWARD_TITLE', 'Set Pack'),
  cost: int('SET_REWARD_COST', 500),
  prompt: str('SET_REWARD_PROMPT', 'Open {packSize}-card pack with only {set} cards. Collect {cardCount} {set} cards. Variants can stack: foil, ghost, misprint, glitch.'),
};
export const setPackConfig = {
  // first 3 letters of card id selecting the set; e.g. GEN. Change manually.
  setPrefix: str('SET_PACK_PREFIX', 'GEN'),
};

export const packConfig = {
  size: int('PACK_SIZE', 5),
  guaranteePremium: bool('GUARANTEE_PREMIUM', false),
};

export const featureFlags = {
  enableChat: bool('ENABLE_CHAT', true),
  chatSenderId: str('CHAT_SENDER_ID', undefined),
};

// Peer-to-peer card trading between viewers (chat-command driven).
// See src/trade.js. `!trade` commands listened for on Twitch chat
// (channel.chat.message EventSub; needs `user:read:chat` scope).
export const tradeConfig = {
  enabled: bool('TRADE_ENABLED', true),
  command: str('TRADE_COMMAND', '!trade'),
  offerTtlMs: int('TRADE_OFFER_TTL_MS', 300_000), // pending-offer expiry; re-checked on accept
  announceChat: bool('TRADE_ANNOUNCE_CHAT', true), // public chat announcements (also needs ENABLE_CHAT)
};

export const ports = {
  overlayPort: int('PORT', 3000),
};

// "Top Collection" leaderboard browser source (http://localhost:PORT/leaderboard).
export const leaderboardConfig = {
  title: str('LEADERBOARD_TITLE', 'Top Collection'),
  // Which stat crowns the top collector: totalAppleSlices | uniqueCards | packsOpened.
  rankBy: str('LEADERBOARD_RANK_BY', 'totalAppleSlices'),
  limit: int('LEADERBOARD_LIMIT', 0), // 0 = include everyone in `users`; `leader` always #1
};
