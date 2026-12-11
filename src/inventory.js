import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths, packConfig } from './config.js';
import { appleSlicesForCard, appleSlicesBaseForCard } from './cards/value.js';
import { cardKey, isFoil, isGhost, isMisprint, isGlitch, normalizeCardKey, variantKey, variantsOf } from './cards/variants.js';
import { cardRecencyMs } from './recency.js';

function load() {
  if (!existsSync(paths.inventoryFile)) return { users: {} };
  try {
    return JSON.parse(readFileSync(paths.inventoryFile, 'utf8'));
  } catch {
    return { users: {} };
  }
}

// Atomic write: serialize to a temp file, then rename over the target.
// Readable (2-space pretty-printed) AND slim: every user recomputed + reduced to source-of-truth
// facts; every field stored is a fact, not a derived copy. Any `data` shape in; slim `data` out.
function save(data) {
  mkdirSync(dirname(paths.inventoryFile), { recursive: true });
  const tmp = `${paths.inventoryFile}.tmp`;
  const users = {};
  for (const [userId, raw] of Object.entries(data?.users ?? {})) {
    const user = recompute(normalizeUser(raw, raw?.userId ?? userId, raw?.userLogin));
    users[userId] = minimalUser(user);
  }
  writeFileSync(tmp, JSON.stringify({ ...data, users }, null, 2));
  renameSync(tmp, paths.inventoryFile);
}

// Grant cards to a viewer, keyed by Twitch user id. Returns updated user record.
// Compact inventory: one `owned` entry per unique cardKey (id + exact variant set), with `count`.
// `acquiredAt` = FIRST time this exact card instance was acquired. Duplicates do not add entries.
// Variants are separate instances: c001, c001:foil, c001:ghost, c001:foil+ghost.
// `packsOpened` counts packs granted (`opts.packs`, default 1; 0 grants no pack).
// `userName` is the Twitch display name; `userLogin` is the lowercase login.
export function grantCards(userId, userLogin, cards, userName = null, opts = {}) {
  const data = load();
  const user = normalizeUser(data.users[userId], userId, userLogin);
  const acquiredAt = new Date().toISOString();

  const incoming = (cards ?? []).map((card) => ({
    ...card,
    appleSlices: appleSlicesForCard(card), // canonical final value...
    baseAppleSlices: appleSlicesBaseForCard(card), // ...and pre-variant base; recompute stays idempotent
    acquiredAt, // recompute() keeps earliest acquiredAt; lastAcquiredAt updated on re-acquire
    lastAcquiredAt: acquiredAt,
    lastPulledAt: acquiredAt, // most recent pack acquisition for this key; trades don't alter it
  }));

  const packsOpenedBefore = packsOpenedOf(user);
  const packsGranted = Number.isFinite(opts.packs) && opts.packs >= 0 ? Math.floor(opts.packs) : 1;

  // Append raw incoming copies, then recompute compacts. Existing `count` is merged.
  user.owned = [...(user.owned ?? []), ...incoming];
  user.packsOpened = packsOpenedBefore + packsGranted;
  if (packsGranted > 0) user.lastPackAt = acquiredAt;
  if (userName) user.userName = userName;
  recompute(user);

  data.users[userId] = minimalUser(user);
  save(data);
  return user;
}

// Thrown when a trade can't be executed (unknown user, insufficient copies, self-trade, ...).
export class TradeError extends Error {
  constructor(message, code = 'trade-error') {
    super(message);
    this.name = 'TradeError';
    this.code = code;
  }
}

// Atomic two-party card swap. Everything is validated BEFORE anything is mutated;
// the inventory file is written once. Card counts are conserved (aGives move to B,
// bGives move to A); nothing is created or destroyed. `packsOpened` is untouched.
//   userAId/userBId: distinct Twitch user ids; both must have inventory records.
//   aGives / bGives: arrays of { key, count } (cardKey; case/variant-order insensitive).
// Throws TradeError on any problem; file is left untouched.
export function swapCards(userAId, userBId, aGives, bGives, opts = {}) {
  if (userAId === userBId) throw new TradeError('cannot trade with yourself', 'self-trade');
  const data = load();
  const users = data.users ?? {};
  const rawA = users[userAId];
  const rawB = users[userBId];
  if (!rawA) throw new TradeError(`unknown user ${userAId}`, 'unknown-user');
  if (!rawB) throw new TradeError(`unknown user ${userBId}`, 'unknown-user');

  const a = recompute(normalizeUser(rawA, userAId, rawA.userLogin)); // canonicalize + settle packsOpened first
  const b = recompute(normalizeUser(rawB, userBId, rawB.userLogin));
  const packsA = a.packsOpened;
  const packsB = b.packsOpened;
  const now = (opts.now ? new Date(opts.now) : new Date()).toISOString();

  // Validate + extract from both sides BEFORE mutating either.
  const incomingForA = extractCards(b, bGives, b.userName ?? b.userLogin ?? userBId, now); // B -> A
  const incomingForB = extractCards(a, aGives, a.userName ?? a.userLogin ?? userAId, now); // A -> B
  // `extractCards` removed copies in-memory; now add incoming on the other side.
  a.owned.push(...incomingForA);
  b.owned.push(...incomingForB);

  recompute(a);
  recompute(b);
  a.packsOpened = packsA; // trading never changes lifetime packs opened
  b.packsOpened = packsB;

  data.users[userAId] = minimalUser(a);
  data.users[userBId] = minimalUser(b);
  save(data);
  return { a, b };
}

// Find an owned entry by normalized card key (case-insensitive; variant order insensitive).
function findOwnedByKey(user, key) {
  const want = normalizeCardKey(key);
  if (!want) return null;
  return (user?.owned ?? []).find((o) => normalizeCardKey(o.key ?? cardKey(o)) === want) ?? null;
}

// Remove `count` copies of each `{key, count}` from `user.owned` (in memory) and
// return raw incoming copies for the other side. Validates totals BEFORE removing.
function extractCards(user, gives, ownerLabel, now) {
  const merged = mergeGives(gives);
  // validate every key first (nothing removed if any check fails)
  for (const { key, count } of merged) {
    const entry = findOwnedByKey(user, key);
    const have = entry?.count ?? 0;
    if (!entry) throw new TradeError(`${ownerLabel} does not own ${key}`, 'not-owned');
    if (have < count) throw new TradeError(`${ownerLabel} owns only ${have}x ${entry.key}, needs ${count}`, 'insufficient');
  }
  const incoming = [];
  for (const { key, count } of merged) {
    const entry = findOwnedByKey(user, key);
    incoming.push(buildIncoming(entry, count, now));
    entry.count -= count;
  }
  user.owned = user.owned.filter((o) => (o.count ?? 1) > 0);
  return incoming;
}

function mergeGives(gives) {
  const map = new Map();
  for (const g of gives ?? []) {
    const key = normalizeCardKey(g?.key);
    if (!key) throw new TradeError('empty card key in trade', 'bad-key');
    const count = positiveInt(g?.count ?? 1, 1);
    map.set(key, (map.get(key) ?? 0) + count);
  }
  return [...map.entries()].map(([key, count]) => ({ key, count }));
}

// Raw copy for the recipient: preserve card data; reset acquisition timestamps; drop counting fields.
function buildIncoming(entry, count, now) {
  const raw = { ...entry };
  delete raw.count;
  delete raw.quantity;
  delete raw.totalAppleSlices;
  delete raw.firstOpenedAt;
  delete raw.lastOpenedAt;
  delete raw.firstAcquiredAt;
  delete raw.lastAcquiredAt;
  delete raw.acquiredAt;
  raw.count = count;
  raw.acquiredAt = now; // recipient acquired this instance now (merged with any earlier acquisition)
  raw.lastAcquiredAt = now;
  return raw;
}

export function getInventory(userId) {
  const user = load().users[userId];
  if (!user) return null;
  return recompute(normalizeUser(user, userId, user.userLogin));
}

// All viewers with recomputed stats (for leaderboards). Single file read.
export function getAllInventories() {
  const data = load();
  return Object.entries(data.users ?? {}).map(([userId, user]) =>
    recompute(normalizeUser(user, user.userId ?? userId, user.userLogin))
  );
}

export function getCollectionSummary(userId) {
  const user = getInventory(userId);
  if (!user) {
    return {
      userId,
      userLogin: null,
      userName: null,
      name: null,
      packsOpened: 0,
      cardsOpened: 0,
      totalOwned: 0,
      uniqueCards: 0,
      uniqueBaseCards: 0,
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
    userName: user.userName ?? null,
    name: user.userName ?? user.userLogin ?? null,
    packsOpened: user.packsOpened ?? 0,
    cardsOpened: user.cardsOpened ?? 0,
    totalOwned: user.cardsOpened ?? 0,
    uniqueCards: user.uniqueCards ?? 0,
    uniqueBaseCards: user.uniqueBaseCards ?? 0,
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
    const lastPulledAt = card.lastPulledAt ?? null;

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
        glitch: isGlitch(card),
        appleSlices: value,
        baseAppleSlices: appleSlicesBaseForCard(card), // pre-variant base; recompute stays idempotent
        count: 0,
        acquiredAt,
        lastAcquiredAt,
        lastPulledAt,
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
    g.glitch = isGlitch(card);
    g.baseAppleSlices = appleSlicesBaseForCard(card);
    g.acquiredAt = earliest(g.acquiredAt, acquiredAt);
    g.lastAcquiredAt = latest(g.lastAcquiredAt, lastAcquiredAt);
    g.lastPulledAt = latest(g.lastPulledAt, lastPulledAt);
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
  const baseCardIds = new Set();
  let totalAppleSlices = 0;
  let cardsOpened = 0;
  let mostValuableCard = null;

  for (const card of owned) {
    const key = card.key;
    const count = card.count ?? 1;
    const value = appleSlicesForCard(card);
    baseCardIds.add(String(card.baseCardId ?? card.id ?? key));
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
      glitch: card.glitch,
      artist: card.artist ?? null,
      appleSlices: value,
      baseAppleSlices: card.baseAppleSlices,
      count,
      totalAppleSlices: count * value,
      acquiredAt: card.acquiredAt,
      lastAcquiredAt: card.lastAcquiredAt,
      card, // alias to compact owned instance
    };
    if (!mostValuableCard) {
      mostValuableCard = { ...card, appleSlices: value };
    } else {
      const currentValue = appleSlicesForCard(mostValuableCard);
      const cardAt = cardRecencyMs(card);
      const currentAt = cardRecencyMs(mostValuableCard);
      const keyOrder = String(card.key ?? '').localeCompare(String(mostValuableCard.key ?? ''));
      if (
        value > currentValue ||
        (value === currentValue && (cardAt > currentAt || (cardAt === currentAt && keyOrder < 0)))
      ) {
        mostValuableCard = { ...card, appleSlices: value };
      }
    }
  }

  user.userName = user.userName ?? null;
  user.owned = owned;
  user.cardsOpened = cardsOpened;
  user.totalAppleSlices = totalAppleSlices;
  user.uniqueCards = owned.length; // unique cardKeys (base id + exact variant set)
  user.uniqueBaseCards = baseCardIds.size; // distinct base cards, variants ignored
  user.cardCounts = cardCounts;
  user.cardsById = cardsById;
  user.mostValuableCard = mostValuableCard;
  user.packsOpened = packsOpenedOf(user, cardsOpened);
  return user;
}

// Packs opened for a user. Explicit counter wins; otherwise derive from cards opened
// (every card comes from a pack of `packConfig.size`, so cardsOpened / packSize ~= packs).
// `cardsOpenedOverride` lets recompute() use the just-recomputed total.
export function packsOpenedOf(user, cardsOpenedOverride) {
  const explicit = user?.packsOpened;
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit >= 0) return Math.floor(explicit);
  if (typeof explicit === 'string' && explicit.trim() !== '' && Number.isFinite(Number(explicit)) && Number(explicit) >= 0) {
    return Math.floor(Number(explicit));
  }
  const cardsOpened = cardsOpenedOverride ?? user?.cardsOpened ?? countCopies(user?.owned);
  return derivePacksOpened(cardsOpened, packConfig.size);
}

export function derivePacksOpened(cardsOpened, packSize) {
  const cards = Number.isFinite(cardsOpened) ? cardsOpened : 0;
  const size = Number.isFinite(packSize) && packSize > 0 ? packSize : 1;
  return Math.round(cards / size);
}

function countCopies(owned) {
  return (owned ?? []).reduce((sum, card) => sum + (Number.isFinite(card?.count) && card.count >= 1 ? Math.floor(card.count) : 1), 0);
}

// What is actually written to inventory.json. Everything derived is recomputed on read
// (see recompute()); only source-of-truth facts are persisted. Reading stays backward-compatible
// with old bulky files (every-copy `owned`, derived stats, legacy timestamps, ...).
const KNOWN_USER_FIELDS = new Set([
  'userId', 'userLogin', 'userName', 'owned', 'packsOpened',
  // recomputed on read; not persisted:
  'cardsOpened', 'totalAppleSlices', 'uniqueCards', 'mostValuableCard', 'uniqueBaseCards', 'cardCounts', 'cardsById',
]);

function minimalUser(user) {
  const out = {
    userId: user.userId,
    userLogin: user.userLogin ?? null,
    userName: user.userName ?? null,
    owned: (user.owned ?? []).map(minimalOwned),
    packsOpened: user.packsOpened ?? 0,
  };
  for (const [k, v] of Object.entries(user ?? {})) {
    if (!KNOWN_USER_FIELDS.has(k) && v !== undefined) out[k] = v; // preserve unknown extra fields
  }
  return out;
}

// Per-copy fields re-emitted by recompute() on every read; never persisted. Unknown fields are kept.
const OWNED_DROP_FIELDS = new Set([
  'key', // = id + variant suffix; re-derived by cardKey()
  'baseCardId', // = id (or preserved alias); re-derived
  'variant', // = variantKey(); re-derived from `variants`
  'foil', 'ghost', 'misprint', 'glitch', // variant flags; re-derived from `variants`
  'appleSlices', // = baseAppleSlices * variant multipliers; re-derived by appleSlicesForCard()
  'quantity', // legacy alias for `count`
  'totalAppleSlices', // = count * appleSlices; re-derived
  'firstOpenedAt', 'lastOpenedAt', 'firstAcquiredAt', // legacy timestamp aliases
  'lastAcquiredAt', // persisted only when it differs from `acquiredAt` (re-add below)
  'acquiredAt', // re-add below (explicit handling)
]);

// Slim owned entry: one per unique cardKey, `count` copies, + first/last acquisition + snapshot facts.
function minimalOwned(card) {
  const out = {};
  for (const [k, v] of Object.entries(card ?? {})) {
    if (!OWNED_DROP_FIELDS.has(k)) out[k] = v; // id, name, rarity, set, type, image, artist, baseAppleSlices, count, variants, unknowns...
  }
  const acquiredAt = card?.acquiredAt ?? null;
  const lastAcquiredAt = card?.lastAcquiredAt ?? acquiredAt;
  out.acquiredAt = acquiredAt;
  // `lastAcquiredAt` omitted when identical to `acquiredAt`; recompute() restores it.
  if (lastAcquiredAt != null && lastAcquiredAt !== acquiredAt) out.lastAcquiredAt = lastAcquiredAt;
  if (Array.isArray(out.variants) && out.variants.length === 0) delete out.variants; // recompute restores []
  if (out.lastPulledAt == null) delete out.lastPulledAt; // recompute restores absent fallback
  // `baseCardId` is re-derived from `id`; persist only when it genuinely differs (lossless).
  const baseCardId = card?.baseCardId;
  if (baseCardId != null && baseCardId !== card?.id) out.baseCardId = baseCardId;
  return out;
}

// Recompute every user, slim to source-of-truth facts, rewrite the file. Lossless + self-checking:
// the slim serialization is re-parsed and re-recomputed in memory and must produce output identical
// to the current in-memory state; on any mismatch nothing is written. Returns byte counts.
export function compactInventory() {
  const data = load();
  const rawBefore = existsSync(paths.inventoryFile) ? readFileSync(paths.inventoryFile, 'utf8') : '';
  const beforeList = [];
  const users = {};
  for (const [userId, raw] of Object.entries(data.users ?? {})) {
    const user = recompute(normalizeUser(raw, raw?.userId ?? userId, raw?.userLogin));
    beforeList.push(user);
    users[userId] = minimalUser(user);
  }
  const out = { ...data, users };
  const serialized = JSON.stringify(out, null, 2);

  // Verify losslessness BEFORE touching disk: re-parse slim JSON, re-recompute, deep-compare.
  const reloaded = JSON.parse(serialized);
  const afterList = Object.entries(reloaded.users ?? {}).map(([userId, raw]) =>
    recompute(normalizeUser(raw, raw?.userId ?? userId, raw?.userLogin))
  );
  if (!canonicalEqual(beforeList, afterList)) {
    throw new Error('compactInventory: slim rewrite would not be lossless; inventory.json left untouched');
  }

  save(out);
  return { before: rawBefore.length, after: serialized.length, users: Object.keys(users).length, inventoryFile: paths.inventoryFile };
}

// Order-insensitive structural equality; `undefined` treated as absent (matches JSON round-trip).
function canonicalEqual(a, b) {
  return canonicalize(a) === canonicalize(b);
}
function canonicalize(v) {
  return JSON.stringify(sortDeep(stripUndefined(v)));
}
function stripUndefined(v) {
  if (Array.isArray(v)) return v.map(stripUndefined);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) if (val !== undefined) out[k] = stripUndefined(val);
    return out;
  }
  return v;
}
function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortDeep(v[k]);
    return out;
  }
  return v;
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
    lastPulledAt,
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
