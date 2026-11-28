import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths } from './config.js';
import { appleSlicesForCard } from './cards/value.js';
import { cardKey, isFoil, isGhost, isMisprint, variantKey, variantsOf } from './cards/variants.js';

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
// Compact inventory: one `owned` entry per unique cardKey (id + exact variant set), with `count`.
// `acquiredAt` = FIRST time this exact card instance was acquired. Duplicates do not add entries.
// Variants are separate instances: c001, c001:foil, c001:ghost, c001:foil+ghost.
export function grantCards(userId, userLogin, cards) {
  const data = load();
  const user = normalizeUser(data.users[userId], userId, userLogin);
  const acquiredAt = new Date().toISOString();

  const incoming = (cards ?? []).map((card) => ({
    ...card,
    appleSlices: appleSlicesForCard(card),
    acquiredAt, // recompute() keeps earliest acquiredAt; lastAcquiredAt updated on re-acquire
    lastAcquiredAt: acquiredAt,
  }));

  // Append raw incoming copies, then recompute compacts. Existing `count` is merged.
  user.owned = [...(user.owned ?? []), ...incoming];
  recompute(user);

  data.users[userId] = minimalUser(user);
  save(data);
  return user;
}

export function getInventory(userId) {
  const user = load().users[userId];
  if (!user) return null;
  return recompute(normalizeUser(user, userId, user.userLogin));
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
    cardsOpened: user.cardsOpened ?? 0,
    totalOwned: user.cardsOpened ?? 0,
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
    ...(existing ?? {}),
    userId,
    userLogin: userLogin ?? existing?.userLogin ?? null,
  };
}

// Compact + recompute. Accepts BOTH old every-copy inventory and new counted inventory.
function recompute(user) {
  const raw = Array.isArray(user.owned) ? user.owned : [];
  const groups = new Map();

  for (const card of raw) {
    const key = cardKey(card);
    const value = appleSlicesForCard(card);
    const count = positiveInt(card.count ?? card.quantity ?? 1, 1);
    const acquiredAt = card.acquiredAt ?? card.firstAcquiredAt ?? card.firstOpenedAt ?? null;
    const lastAcquiredAt = card.lastAcquiredAt ?? card.lastOpenedAt ?? acquiredAt;

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        id: card.id ?? null,
        baseCardId: card.baseCardId ?? card.id ?? null,
        name: card.name ?? null,
        rarity: card.rarity ?? 'common',
        set: card.set ?? null,
        type: card.type ?? null,
        image: card.image ?? '',
        variant: variantKey(card),
        variants: variantsOf(card),
        foil: isFoil(card),
        ghost: isGhost(card),
        misprint: isMisprint(card),
        appleSlices: value,
        baseAppleSlices: card.baseAppleSlices ?? null,
        count: 0,
        acquiredAt,
        lastAcquiredAt,
        // Full original fields preserved for forward compatibility, minus counting fields.
        ...stripCounting(card),
      });
    }

    const g = groups.get(key);
    g.count += count;
    g.appleSlices = value;
    g.variant = variantKey(card);
    g.variants = variantsOf(card);
    g.foil = isFoil(card);
    g.ghost = isGhost(card);
    g.misprint = isMisprint(card);
    if (card.baseAppleSlices !== undefined) g.baseAppleSlices = card.baseAppleSlices;
    g.acquiredAt = earliest(g.acquiredAt, acquiredAt);
    g.lastAcquiredAt = latest(g.lastAcquiredAt, lastAcquiredAt);
  }

  const owned = [...groups.values()]
    .map((g) => {
      const { ...card } = g;
      delete card.count; // re-add cleanly
      return { ...card, count: groups.get(g.key).count };
    })
    .sort((a, b) => String(a.acquiredAt ?? '').localeCompare(String(b.acquiredAt ?? '')) || a.key.localeCompare(b.key));

  const cardCounts = {};
  const cardsById = {};
  let totalAppleSlices = 0;
  let cardsOpened = 0;
  let mostValuableCard = null;

  for (const card of owned) {
    const key = card.key;
    const count = card.count ?? 1;
    const value = appleSlicesForCard(card);
    cardCounts[key] = count;
    cardsOpened += count;
    totalAppleSlices += count * value;
    cardsById[key] = {
      key,
      id: card.id,
      baseCardId: card.baseCardId,
      name: card.name,
      rarity: card.rarity,
      variant: card.variant,
      variants: card.variants,
      foil: card.foil,
      ghost: card.ghost,
      misprint: card.misprint,
      appleSlices: value,
      baseAppleSlices: card.baseAppleSlices,
      count,
      totalAppleSlices: count * value,
      acquiredAt: card.acquiredAt,
      lastAcquiredAt: card.lastAcquiredAt,
      card, // alias to compact owned instance
    };
    if (!mostValuableCard || value > appleSlicesForCard(mostValuableCard) ||
        (value === appleSlicesForCard(mostValuableCard) &&
          String(card.acquiredAt ?? '').localeCompare(String(mostValuableCard.acquiredAt ?? '')) < 0)) {
      mostValuableCard = { ...card, appleSlices: value };
    }
  }

  user.owned = owned;
  user.cardsOpened = cardsOpened;
  user.totalAppleSlices = totalAppleSlices;
  user.uniqueCards = owned.length;
  user.cardCounts = cardCounts;
  user.cardsById = cardsById;
  user.mostValuableCard = mostValuableCard;
  return user;
}

// What is actually written to inventory.json. Derived fields are not persisted.
function minimalUser(user) {
  return {
    userId: user.userId,
    userLogin: user.userLogin ?? null,
    owned: user.owned ?? [],
    cardsOpened: user.cardsOpened ?? 0,
    totalAppleSlices: user.totalAppleSlices ?? 0,
    uniqueCards: user.uniqueCards ?? 0,
    mostValuableCard: user.mostValuableCard ?? null,
  };
}

function stripCounting(card) {
  const {
    count,
    quantity,
    totalAppleSlices,
    firstOpenedAt,
    lastOpenedAt,
    firstAcquiredAt,
    lastAcquiredAt,
    ...rest
  } = card;
  return rest;
}

function positiveInt(value, fallback) {
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

function earliest(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return String(a).localeCompare(String(b)) <= 0 ? a : b;
}

function latest(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return String(a).localeCompare(String(b)) >= 0 ? a : b;
}
