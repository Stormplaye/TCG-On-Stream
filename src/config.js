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

export const scopes = str('TWITCH_SCOPES', 'channel:manage:redemptions user:write:chat')
  .split(/\s+/)
  .filter(Boolean);

const dataDir = str('DATA_DIR', 'data');

export const paths = {
  dataDir,
  tokensFile: `${dataDir}/tokens.json`,
  inventoryFile: `${dataDir}/inventory.json`,
  processedFile: `${dataDir}/processed.json`,
  rewardFile: `${dataDir}/reward.json`,
  showoffRewardFile: `${dataDir}/showoff-reward.json`,
  cardsFile: str('CARDS_FILE', `${dataDir}/cards.json`),
};

export const rewardConfig = {
  title: str('REWARD_TITLE', 'Open Pack'),
  cost: int('REWARD_COST', 500), // Twitch channel-points cost; apple slices are collection value
  prompt: str('REWARD_PROMPT', 'Open {packSize}-card pack. Collect {cardCount} base cards. Variants can stack: foil, ghost, misprint.'),
};

export const showoffRewardConfig = {
  title: str('SHOWOFF_REWARD_TITLE', 'Show Off'),
  cost: int('SHOWOFF_REWARD_COST', 20),
  prompt: str('SHOWOFF_REWARD_PROMPT', 'Spend channel points to show your 5 most valuable cards and collection stats!'),
};

export const packConfig = {
  size: int('PACK_SIZE', 5),
  guaranteePremium: bool('GUARANTEE_PREMIUM', false),
};

export const featureFlags = {
  enableChat: bool('ENABLE_CHAT', true),
  chatSenderId: str('CHAT_SENDER_ID', undefined),
};

export const ports = {
  overlayPort: int('PORT', 3000),
};
