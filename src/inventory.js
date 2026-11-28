import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths } from './config.js';
import { appleSlicesForCard } from './cards/value.js';
import { cardKey, isFoil, isGhost, variantKey, variantsOf } from './cards/variants.js';

function load() {
  if (!existsSync(paths.inventoryFile)) return { users: {} };
  try {
    return JSON.parse(readFileSync(paths.inventoryFile, 'utf8'));
  } catch {
    return { users: {} };
  }
}

function save(data) {
  mkdirSync(dirname(paths.inventoryFile), { recursive: true });
  writeFileSync(paths.inventoryFile, JSON.stringify(data, null, 2));
}

// Grant cards to a viewer, keyed by Twitch user id. Returns updated user record.
// Every opened copy is kept in `owned`. Apple-slice totals include duplicates.
// Variants (e.g. foil) are tracked separately from base cards via cardKey().
export function grantCards(userId, userLogin, cards) {
  const data = load();
  const user = normalizeUser(data.users[userId], userId, userLogin);
  const acquiredAt = new Date().toISOString();

  const stamped = (cards ?? []).map((card) => ({
    ...card,
    appleSlices: appleSlicesForCard(card),
    acquiredAt,
  }));

  user.owned.push(...stamped);
  recompute(user);

  data.users[userId] = user;
  save(data);
  return user;
}

export function getInventory(userId) {
  return load().users[userId] ?? null;
}

export function getCollectionSummary(userId) {
  const user = getInventory(userId);
  if (!user) {
    return {
      userId,
      userLogin: null,
      cardsOpened: 0,
      totalOwned: 0,
      uniqueCards: 0,
      totalAppleSlices: 0,
      mostValuableCard: null,
      cardCounts: {},
      cardsById: {},
      owned: [],
    };
  }
  return {
    userId: user.userId ?? userId,
    userLogin: user.userLogin ?? null,
    cardsOpened: user.cardsOpened ?? user.owned?.length ?? 0,
    totalOwned: user.cardsOpened ?? user.owned?.length ?? 0,
    uniqueCards: user.uniqueCards ?? 0,
    totalAppleSlices: user.totalAppleSlices ?? 0,
    mostValuableCard: user.mostValuableCard ?? null,
    cardCounts: user.cardCounts ?? {},
    cardsById: user.cardsById ?? {},
    owned: user.owned ?? [],
  };
}

function normalizeUser(existing, userId, userLogin) {
  return {
    userId,
    userLogin: userLogin ?? existing?.userLogin ?? null,
    owned: Array.isArray(existing?.owned) ? existing.owned : [],
    cardsOpened: 0,
    totalAppleSlices: 0,
    uniqueCards: 0,
    cardCounts: {},
    cardsById: {},
    mostValuableCard: null,
    ...(existing ?? {}),
    userId,
    userLogin: userLogin ?? existing?.userLogin ?? null,
  };
}

function recompute(user) {
  const owned = Array.isArray(user.owned) ? user.owned : [];
  const cardCounts = {};
  const cardsById = {};
  let totalAppleSlices = 0;
  let mostValuableCard = null;

  for (const card of owned) {
    const value = appleSlicesForCard(card);
    totalAppleSlices += value;

    const key = cardKey(card);
    cardCounts[key] = (cardCounts[key] ?? 0) + 1;

    const acquiredAt = card.acquiredAt ?? null;
    const summary =
      cardsById[key] ??
      {
        key,
        id: card.id ?? null,
        baseCardId: card.baseCardId ?? card.id ?? null,
        name: card.name ?? null,
        rarity: card.rarity ?? 'common',
        variant: variantKey(card),
        variants: variantsOf(card),
        foil: isFoil(card),
        ghost: isGhost(card),
        appleSlices: value,
        baseAppleSlices: card.baseAppleSlices ?? null,
        count: 0,
        totalAppleSlices: 0,
        firstOpenedAt: acquiredAt,
        lastOpenedAt: acquiredAt,
        card: { ...card },
      };

    summary.name = card.name ?? summary.name;
    summary.rarity = card.rarity ?? summary.rarity;
    summary.variant = variantKey(card);
    summary.variants = variantsOf(card);
    summary.foil = isFoil(card);
    summary.ghost = isGhost(card);
    summary.appleSlices = value;
    summary.baseAppleSlices = card.baseAppleSlices ?? summary.baseAppleSlices ?? null;
    summary.count += 1;
    summary.totalAppleSlices += value;
    summary.firstOpenedAt = summary.firstOpenedAt ?? acquiredAt;
    summary.lastOpenedAt = acquiredAt ?? summary.lastOpenedAt;
    summary.card = { ...card };
    cardsById[key] = summary;

    if (!mostValuableCard || value > appleSlicesForCard(mostValuableCard)) {
      mostValuableCard = { ...card, appleSlices: value };
    }
  }

  user.owned = owned.map((card) => ({ ...card, appleSlices: appleSlicesForCard(card) }));
  user.cardsOpened = owned.length;
  user.totalAppleSlices = totalAppleSlices;
  user.uniqueCards = Object.keys(cardCounts).length;
  user.cardCounts = cardCounts;
  user.cardsById = cardsById;
  user.mostValuableCard = mostValuableCard;
  return user;
}
