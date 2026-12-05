import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { paths, tradeConfig, featureFlags } from './config.js';
import { cardKey, normalizeCardKey, variantKey, variantsOf } from './cards/variants.js';
import { appleSlicesForCard } from './cards/value.js';
import { getAllInventories, swapCards, TradeError } from './inventory.js';
import { sendChatMessage } from './twitch/helix.js';
import { log } from './log.js';

// ---------------------------------------------------------------------------
// Peer-to-peer card trading.
//
// Mutual-consent swap between two viewers. NOTHING moves when an offer is
// created; cards only change hands when the TARGET accepts, at which point
// ownership is re-validated and the swap executed atomically (single inventory
// transaction; see inventory.swapCards). Trading is strictly non-monetary:
// card counts are conserved, total apple-slice value is conserved per swap,
// `packsOpened` is untouched. Every completed trade is appended to an audit log.
//
// Chat command grammar (prefix `!trade`, configurable via TRADE_COMMAND;
// matching is case-insensitive; `@` on usernames optional):
//   !trade @user GIVE for WANT      propose swap; GIVE=card you give, WANT=card you want
//   !trade @user GIVE -> WANT       (aliases: `=>`, `swap`; subcommand alias `offer`)
//   !trade accept [@user]           accept newest pending offer addressed to you [from @user]
//   !trade decline [@user]          decline a pending offer addressed to you
//   !trade cancel [@user]           withdraw your own pending offer [to @user]
//   !trade list                     list your pending incoming + outgoing offers
//   !trade help                     usage
//
// Card references use the inventory `cardKey` OR the card NAME: `c001`, `c001:foil`, `c001:ghost`,
// `c001:misprint`, `c001:glitch`, `c001:foil+ghost`, ..., or `Static Spark`, `Static Spark:foil`, ...
// (id/name/variant order/case insensitive; id wins if a name collides; ambiguous names are rejected
// with the matching keys listed). Optional copy count suffix: `c001*2`, `Static Spark*2`.
// Unknown/unowned references are rejected.
// Pending offers expire after TRADE_OFFER_TTL_MS; ownership is re-checked on accept.
// ---------------------------------------------------------------------------

export class TradeCommandError extends TradeError {
  constructor(message, code = 'trade-command') {
    super(message, code);
    this.name = 'TradeCommandError';
  }
}

// ---------- command parsing ----------

export function isTradeCommand(text, command = tradeConfig.command) {
  const prefix = String(command ?? '!trade').toLowerCase();
  const raw = String(text ?? '').trim().toLowerCase();
  return raw === prefix || raw.startsWith(prefix + ' ') || raw.startsWith(prefix + '\n');
}

// Returns null if `text` isn't a trade command; otherwise a parsed command:
//   { kind: 'help'|'list'|'accept'|'decline'|'cancel'|'offer'|'invalid', ... }
export function parseTradeCommand(text, opts = {}) {
  const command = String(opts.command ?? tradeConfig.command ?? '!trade');
  const raw = String(text ?? '').trim();
  if (!isTradeCommand(raw, command)) return null;
  const rest = raw.slice(command.length).trim();
  if (!rest) return { kind: 'help' };

  const tokens = rest.split(/\s+/);
  const first = tokens[0].toLowerCase();

  if (first === 'help' || first === '?' || first === 'usage') return { kind: 'help' };
  if (first === 'list' || first === 'offers' || first === 'status' || first === 'pending') return { kind: 'list' };
  if (first === 'accept' || first === 'yes' || first === 'confirm' || first === 'agree')
    return { kind: 'accept', target: cleanUser(tokens[1]) };
  if (first === 'decline' || first === 'reject' || first === 'no' || first === 'deny')
    return { kind: 'decline', target: cleanUser(tokens[1]) };
  if (first === 'cancel' || first === 'withdraw' || first === 'remove' || first === 'revoke')
    return { kind: 'cancel', target: cleanUser(tokens[1]) };

  // Offer forms. Optional subcommand keyword `offer`/`propose`.
  let i = 0;
  if (first === 'offer' || first === 'propose' || first === 'trade' || first === 'swap') i = 1;

  const target = cleanUser(tokens[i]);
  if (!target) return { kind: 'invalid', reason: 'missing @user', raw };
  i += 1;

  const rest2 = tokens.slice(i);
  const sepIndex = findSeparator(rest2);
  let giveToken;
  let wantToken;
  if (sepIndex >= 0) {
    giveToken = rest2.slice(0, sepIndex).join(' ');
    wantToken = rest2.slice(sepIndex + 1).join(' ');
  } else if (rest2.length === 2) {
    // shorthand without `for`: `!trade @user GIVE WANT` (hmm: ambiguous; still accept)
    giveToken = rest2[0];
    wantToken = rest2[1];
  } else {
    return { kind: 'invalid', reason: `expected GIVE for WANT (got ${rest2.join(' ') || 'nothing'})`, raw };
  }

  const give = parseCardToken(giveToken);
  const get = parseCardToken(wantToken);
  if (!give) return { kind: 'invalid', reason: `couldn't read card to give from "${giveToken}"`, raw };
  if (!get) return { kind: 'invalid', reason: `couldn't read wanted card from "${wantToken}"`, raw };
  return { kind: 'offer', target, give, get, raw };
}

const FOR_SEPARATORS = new Set(['for', '->', '=>', '<->', '<=>', 'swap', 'trade']);

function findSeparator(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (FOR_SEPARATORS.has(tokens[i].toLowerCase())) return i;
  }
  return -1;
}

function cleanUser(token) {
  if (!token) return null;
  const t = String(token).trim().replace(/^@/, '').replace(/[,:;]+$/, '');
  return t || null;
}

// Parse a card token: REFERENCE or REFERENCE*N (N copies, default 1).
// REFERENCE is either an inventory cardKey (`c001`, `c001:foil`, `c001:foil+ghost`, ...)
// OR a card NAME (`Static Spark`, `Static Spark:foil`); resolution happens per-user in
// resolveCardReference(). `key` = normalized key attempt; `query` = raw reference text
// (count removed, variant kept) used for name matching; key/name matching is case-insensitive.
export function parseCardToken(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  let count = 1;
  const m = s.match(/\*(\d+)$/);
  if (m) {
    count = Math.max(1, Number.parseInt(m[1], 10) || 1);
    s = s.slice(0, s.length - m[0].length).trim();
  }
  const key = normalizeCardKey(s);
  if (!key) return null;
  return { key, count, query: s };
}

// ---------- card reference resolution (id OR name) ----------

// Resolve a card reference against a user's OWNED inventory.
//   1) exact `cardKey` match (id + exact variant; case/variant-order insensitive)  [unchanged behavior]
//   2) NAME match: card `name`, case-insensitive, whitespace-collapsed; optional variant suffix
//      `Name:foil`, `Name:ghost`, `Name:misprint`, `Name:glitch`, `Name:foil+ghost`, `Name:normal`, ...
// `ref` is a raw token string OR a parsed { key, query, count } from parseCardToken.
// Returns { entry, count } | null. Throws TradeCommandError('ambiguous') if a name matches >1 owned card.
export function resolveCardReference(user, ref) {
  const parsed = typeof ref === 'string' ? parseCardToken(ref) : ref;
  if (!parsed) return null;
  const owned = user?.owned ?? [];
  const count = Number.isFinite(parsed.count) && parsed.count >= 1 ? Math.floor(parsed.count) : 1;

  // 1) exact key. NOTE: an UNKNOWN variant suffix must not silently match a less-variant key.
  const query = parsed.query ?? parsed.key ?? '';
  const wantKey = parsed.key ?? normalizeCardKey(query);
  const byKey = hasUnknownVariant(query) ? null : owned.find((o) => normalizeCardKey(o.key ?? cardKey(o)) === wantKey);
  if (byKey) return { entry: byKey, count };

  // 2) name match
  const { name, variant } = splitVariant(query);
  const nameNorm = normName(name);
  if (!nameNorm) return null;
  let matches = owned.filter((o) => normName(o.name) === nameNorm);
  if (variant !== null) {
    const wantVariant = variant; // 'normal' or sorted joined variants e.g. 'foil+ghost'
    matches = matches.filter((o) => variantKey(o) === wantVariant);
  }
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    const list = matches.map((o) => o.key ?? cardKey(o)).sort().join(', ');
    throw new TradeCommandError(
      `"${name}" is ambiguous; ${matches.length} owned cards match. Use an exact key: ${list}`,
      'ambiguous'
    );
  }
  return { entry: matches[0], count };
}

// Split an optional trailing variant suffix off a reference. `Static Spark:foil` ->
// { name:'Static Spark', variant:'foil' }; `Static Spark` -> { name:'Static Spark', variant:null };
// unknown suffixes are treated as part of the name. `Name:normal` -> variant 'normal'.
function splitVariant(query) {
  const s = String(query ?? '').trim();
  const idx = s.lastIndexOf(':');
  if (idx < 0) return { name: s, variant: null };
  const suffix = s.slice(idx + 1).trim();
  const variants = variantsOf({ variant: suffix }); // normalized list; 'normal'/unknown -> []
  const isVariant = suffix === '' || suffix.toLowerCase() === 'normal' || variants.length > 0;
  if (!isVariant) return { name: s, variant: null };
  return { name: s.slice(0, idx).trim(), variant: variants.length ? variants.join('+') : 'normal' };
}

function normName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

const KNOWN_VARIANTS = new Set(['foil', 'ghost', 'misprint', 'glitch']);
// True if a trailing `:variant` suffix names something that isn't a real variant
// (and isn't 'normal'). Prevents `c001:xyz` from silently matching plain `c001`.
function hasUnknownVariant(query) {
  const s = String(query ?? '').trim();
  const idx = s.lastIndexOf(':');
  if (idx < 0) return false;
  const suffix = s.slice(idx + 1).trim();
  if (suffix === '') return false; // `c001:` -> treat as no variant, harmless
  const parts = suffix.split(/[+\s,]+/).map((p) => p.trim().toLowerCase()).filter(Boolean).filter((p) => p !== 'normal');
  return parts.some((p) => !KNOWN_VARIANTS.has(p));
}

// ---------- user matching ----------

function normalizeLogin(name) {
  return String(name ?? '').trim().replace(/^@/, '').toLowerCase();
}

export function findUserByName(users, name) {
  const want = normalizeLogin(name);
  if (!want) return null;
  return (
    (users ?? []).find((u) => String(u.userId ?? '') === want) ??
    (users ?? []).find((u) => normalizeLogin(u.userLogin) === want) ??
    (users ?? []).find((u) => normalizeLogin(u.userName) === want) ??
    null
  );
}

function userName(u) {
  return u?.userName ?? u?.userLogin ?? (u?.userId != null ? String(u.userId) : 'unknown');
}

function cardLabel(entry) {
  if (!entry) return 'unknown card';
  const key = entry.key ?? '';
  return `${entry.name ?? entry.id ?? 'card'} (${key})`;
}

// ---------- offer persistence (data/trades.json) ----------

function loadStore() {
  if (!existsSync(paths.tradesFile)) return { offers: [], completed: [], processedMessageIds: [] };
  try {
    const data = JSON.parse(readFileSync(paths.tradesFile, 'utf8'));
    return {
      offers: Array.isArray(data.offers) ? data.offers : [],
      completed: Array.isArray(data.completed) ? data.completed : [],
      processedMessageIds: Array.isArray(data.processedMessageIds) ? data.processedMessageIds : [],
    };
  } catch {
    return { offers: [], completed: [], processedMessageIds: [] };
  }
}

function saveStore(store) {
  mkdirSync(dirname(paths.tradesFile), { recursive: true });
  const tmp = `${paths.tradesFile}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2));
  renameSync(tmp, paths.tradesFile);
}

function purgeExpired(store, now) {
  store.offers = store.offers.filter((o) => !isExpired(o, now));
}

function isExpired(offer, now) {
  const exp = Date.parse(offer?.expiresAt ?? '');
  return Number.isFinite(exp) && exp <= now;
}

const COMPLETED_HISTORY_LIMIT = 200;
const PROCESSED_MESSAGE_LIMIT = 500;

// ---------- main entry ----------

// Process one viewer's trade command. Returns null if `text` isn't a trade command.
// Returns { ok, kind, message, ... } otherwise. Never throws for user error;
// inventory is only mutated on a fully validated accept.
export async function processTradeCommand(actor, text, opts = {}) {
  const cfg = { ...tradeConfig, ...(opts.config ?? {}) };
  if (!isTradeCommand(text, cfg.command)) return null;

  const parsed = parseTradeCommand(text, { command: cfg.command });
  const kind = parsed?.kind ?? 'invalid';
  const emit = opts.emit;
  const dryRun = opts.dryRun ?? false;
  const now = opts.now ?? Date.now();
  const chat = {
    enabled: (opts.enableChat ?? featureFlags.enableChat) && cfg.announceChat !== false && !dryRun,
    broadcasterId: opts.broadcasterId ?? null,
    senderId: opts.chatSenderId ?? featureFlags.chatSenderId ?? opts.broadcasterId ?? null,
  };

  const reply = async (result) => {
    if (result.message) await announce(chat, result.message);
    return result;
  };

  if (!cfg.enabled) {
    return reply({ ok: false, kind: 'disabled', message: 'Trading is currently disabled.' });
  }

  // Idempotency for Twitch EventSub at-least-once delivery (message id).
  const messageId = opts.messageId ?? null;
  if (messageId) {
    const store = loadStore();
    if (store.processedMessageIds.includes(messageId)) {
      return { ok: true, kind: 'duplicate', message: null, duplicate: true };
    }
  }

  const me = { id: String(actor?.id ?? ''), login: actor?.login ?? null, name: actor?.name ?? actor?.login ?? null };
  if (!me.id) return reply({ ok: false, kind, message: 'could not identify you; try again.' });

  try {
    let result;
    switch (kind) {
      case 'help':
        result = { ok: true, kind: 'help', message: helpText(cfg.command) };
        break;
      case 'invalid':
        result = { ok: false, kind: 'invalid', message: `${parsed.reason}. ${helpText(cfg.command)}` };
        break;
      case 'offer':
        result = await createOffer(me, parsed, { cfg, emit, now });
        break;
      case 'accept':
        result = await acceptOffer(me, parsed, { emit, now });
        break;
      case 'decline':
        result = await declineOffer(me, parsed, { now });
        break;
      case 'cancel':
        result = await cancelOffer(me, parsed, { now });
        break;
      case 'list':
        result = listOffers(me, { now });
        break;
      default:
        result = { ok: false, kind, message: helpText(cfg.command) };
    }

    // Record message id so redelivered chat events don't repeat side effects.
    if (messageId) {
      const store = loadStore();
      store.processedMessageIds.push(messageId);
      if (store.processedMessageIds.length > PROCESSED_MESSAGE_LIMIT)
        store.processedMessageIds = store.processedMessageIds.slice(-PROCESSED_MESSAGE_LIMIT);
      saveStore(store);
    }

    return await reply(result);
  } catch (err) {
    log.error('trade command failed', kind, err.message);
    const message = err instanceof TradeError ? err.message : `trade failed: ${err.message}`;
    emit?.({ type: 'trade-error', kind, message });
    return await reply({ ok: false, kind, message });
  }
}

// ---------- offer lifecycle ----------

async function createOffer(me, parsed, { cfg, emit, now }) {
  const users = getAllInventories();
  const proposer = users.find((u) => String(u.userId) === me.id) ?? null;
  const displayName = userName(proposer ?? me);

  if (!proposer) throw new TradeCommandError('you have no cards to trade yet.', 'no-cards');
  const target = findUserByName(users, parsed.target);
  if (!target) throw new TradeCommandError(`couldn't find viewer @${parsed.target} (they need cards too).`, 'unknown-user');
  if (String(target.userId) === me.id) throw new TradeCommandError("you can't trade with yourself.", 'self-trade');

  // Both sides must currently own the requested card (by key OR name; re-checked again on accept).
  const giveRef = resolveCardReference(proposer, parsed.give);
  if (!giveRef) throw new TradeCommandError(`you don't own ${parsed.give.query ?? parsed.give.key}.`, 'not-owned');
  const giveEntry = giveRef.entry;
  const giveCount = giveRef.count;
  if ((giveEntry.count ?? 0) < giveCount)
    throw new TradeCommandError(`you own only ${giveEntry.count}x ${giveEntry.key}; can't offer ${giveCount}.`, 'insufficient');
  const wantRef = resolveCardReference(target, parsed.get);
  if (!wantRef) throw new TradeCommandError(`@${target.userLogin ?? target.userName} doesn't own ${parsed.get.query ?? parsed.get.key}.`, 'not-owned');
  const wantEntry = wantRef.entry;
  const wantCount = wantRef.count;
  if ((wantEntry.count ?? 0) < wantCount)
    throw new TradeCommandError(`@${target.userLogin ?? target.userName} owns only ${wantEntry.count}x ${wantEntry.key}.`, 'insufficient');

  const ttl = Number.isFinite(cfg.offerTtlMs) && cfg.offerTtlMs > 0 ? cfg.offerTtlMs : 300_000;
  const offer = {
    id: `tr-${randomUUID()}`,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
    proposer: { id: me.id, login: me.login, name: displayName },
    target: { id: String(target.userId), login: target.userLogin ?? null, name: userName(target) },
    give: { key: giveEntry.key, count: giveCount }, // proposer -> target
    get: { key: wantEntry.key, count: wantCount }, // target -> proposer
    giveCard: publicCard(giveEntry),
    getCard: publicCard(wantEntry),
  };

  const store = loadStore();
  purgeExpired(store, now);
  // one pending offer per proposer->target pair: replace existing
  store.offers = store.offers.filter(
    (o) => !(String(o.proposer?.id) === me.id && String(o.target?.id) === String(target.userId))
  );
  store.offers.push(offer);
  saveStore(store);

  const proposerName = offer.proposer.name ?? me.id;
  const targetName = offer.target.name ?? offer.target.login ?? offer.target.id;
  const giveLabel = `${fmt(giveCount)} ${cardLabel(giveEntry)}`;
  const getLabel = `${fmt(wantCount)} ${cardLabel(wantEntry)}`;
  const message =
    `@${target.userLogin ?? targetName}, @${me.login ?? proposerName} offers ${giveLabel} for ${getLabel}. ` +
    `Type "${cfg.command} accept @${me.login ?? proposerName}" to accept, "${cfg.command} decline @${me.login ?? proposerName}" to decline. ` +
    `Expires in ${Math.round(ttl / 60000)}m.`;

  emit?.({ type: 'trade-offer', offer });
  return { ok: true, kind: 'offer', message, offer };
}

async function acceptOffer(me, parsed, { emit, now }) {
  const store = loadStore();
  purgeExpired(store, now);

  const mine = store.offers
    .filter((o) => String(o.target?.id) === me.id)
    .filter((o) => !parsed.target || matchUser(o.proposer, parsed.target))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const offer = mine[0];
  if (!offer) {
    saveStore(store);
    throw new TradeCommandError(
      parsed.target ? `no pending offer from @${parsed.target} for you.` : 'no pending trade offer for you.',
      'no-offer'
    );
  }

  // Atomic re-validation + swap. Proposer gives `give`, target gives `get`.
  let swap;
  try {
    swap = swapCards(
      offer.proposer.id,
      me.id,
      [{ key: offer.give.key, count: offer.give.count }], // proposer -> me
      [{ key: offer.get.key, count: offer.get.count }], // me -> proposer
      { now }
    );
  } catch (err) {
    // Can't be satisfied anymore (ownership changed / expired): void the offer.
    store.offers = store.offers.filter((o) => o.id !== offer.id);
    saveStore(store);
    if (err instanceof TradeError) throw new TradeCommandError(`offer voided: ${err.message}`, err.code);
    throw err;
  }

  store.offers = store.offers.filter((o) => o.id !== offer.id);
  const completed = {
    id: offer.id,
    completedAt: new Date(now).toISOString(),
    proposer: offer.proposer,
    target: offer.target,
    proposerGave: { key: offer.give.key, count: offer.give.count },
    targetGave: { key: offer.get.key, count: offer.get.count },
  };
  store.completed.push(completed);
  if (store.completed.length > COMPLETED_HISTORY_LIMIT)
    store.completed = store.completed.slice(-COMPLETED_HISTORY_LIMIT);
  saveStore(store);

  const proposerName = offer.proposer.name ?? offer.proposer.login ?? offer.proposer.id;
  const targetName = offer.target.name ?? me.name ?? me.id;
  const proposerLogin = offer.proposer.login ?? proposerName;
  const targetLogin = me.login ?? targetName;
  const giveLabel = `${fmt(offer.give.count)} ${cardLabel(offer.giveCard)}`;
  const getLabel = `${fmt(offer.get.count)} ${cardLabel(offer.getCard)}`;

  emit?.({
    type: 'trade',
    tradeId: offer.id,
    proposer: offer.proposer,
    target: { id: me.id, login: me.login, name: targetName },
    proposerGave: { key: offer.give.key, count: offer.give.count, card: offer.giveCard },
    targetGave: { key: offer.get.key, count: offer.get.count, card: offer.getCard },
    proposerTotals: totalsOf(swap.a),
    targetTotals: totalsOf(swap.b),
  });

  return {
    ok: true,
    kind: 'accept',
    tradeId: offer.id,
    message: `Trade complete! @${proposerLogin} gave ${giveLabel} to @${targetLogin}; @${targetLogin} gave ${getLabel} to @${proposerLogin}.`,
    trade: completed,
  };
}

async function declineOffer(me, parsed, { now }) {
  const store = loadStore();
  purgeExpired(store, now);
  const mine = store.offers.filter(
    (o) => String(o.target?.id) === me.id && (!parsed.target || matchUser(o.proposer, parsed.target))
  );
  const offer = mine.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (!offer) throw new TradeCommandError('no pending offer to decline.', 'no-offer');
  store.offers = store.offers.filter((o) => o.id !== offer.id);
  saveStore(store);
  const from = offer.proposer.login ?? offer.proposer.name ?? offer.proposer.id;
  return { ok: true, kind: 'decline', message: `Declined @${from}'s offer.` };
}

async function cancelOffer(me, parsed, { now }) {
  const store = loadStore();
  purgeExpired(store, now);
  const mine = store.offers.filter(
    (o) => String(o.proposer?.id) === me.id && (!parsed.target || matchUser(o.target, parsed.target))
  );
  const offer = mine.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (!offer) throw new TradeCommandError('no pending offer of yours to cancel.', 'no-offer');
  store.offers = store.offers.filter((o) => o.id !== offer.id);
  saveStore(store);
  const to = offer.target.login ?? offer.target.name ?? offer.target.id;
  return { ok: true, kind: 'cancel', message: `Cancelled your pending offer to @${to}.` };
}

function listOffers(me, { now }) {
  const store = loadStore();
  purgeExpired(store, now);
  saveStore(store);
  const incoming = store.offers.filter((o) => String(o.target?.id) === me.id);
  const outgoing = store.offers.filter((o) => String(o.proposer?.id) === me.id);
  const fmtOffer = (o, dir) =>
    dir === 'in'
      ? `from @${o.proposer.login ?? o.proposer.name}: ${fmt(o.give.count)} ${o.give.key} for ${fmt(o.get.count)} ${o.get.key}`
      : `to @${o.target.login ?? o.target.name}: ${fmt(o.give.count)} ${o.give.key} for ${fmt(o.get.count)} ${o.get.key}`;
  const parts = [];
  if (incoming.length) parts.push(`incoming: ${incoming.map((o) => fmtOffer(o, 'in')).join('; ')}`);
  if (outgoing.length) parts.push(`outgoing: ${outgoing.map((o) => fmtOffer(o, 'out')).join('; ')}`);
  return { ok: true, kind: 'list', message: parts.length ? `Pending trades — ${parts.join(' | ')}` : 'No pending trades.', incoming, outgoing };
}

function matchUser(user, name) {
  const want = normalizeLogin(name);
  return normalizeLogin(user?.login) === want || normalizeLogin(user?.name) === want || String(user?.id ?? '') === want;
}

function publicCard(entry) {
  if (!entry) return null;
  return {
    key: entry.key,
    id: entry.id,
    baseCardId: entry.baseCardId,
    name: entry.name,
    rarity: entry.rarity,
    set: entry.set,
    type: entry.type,
    image: entry.image,
    variants: entry.variants,
    variant: entry.variant,
    foil: entry.foil,
    ghost: entry.ghost,
    misprint: entry.misprint,
    glitch: entry.glitch,
    artist: entry.artist ?? null,
    appleSlices: appleSlicesForCard(entry),
    baseAppleSlices: entry.baseAppleSlices,
  };
}

function totalsOf(user) {
  return {
    cardsOpened: user?.cardsOpened ?? 0,
    totalOwned: user?.cardsOpened ?? 0,
    uniqueCards: user?.uniqueCards ?? 0,
    totalAppleSlices: user?.totalAppleSlices ?? 0,
    packsOpened: user?.packsOpened ?? 0,
  };
}

function fmt(n) {
  return `${n}x`;
}

function helpText(command) {
  return (
    `Trading: ${command} @user GIVE for WANT · ${command} accept @user · ${command} decline @user · ` +
    `${command} cancel @user · ${command} list. ` +
    `Cards can be referenced by id key (c001, c001:foil, c001:foil+ghost+misprint, c001:glitch) OR card name (Static Spark, Static Spark:foil); add *N for counts. ` +
    `Mutual consent: nothing moves until they accept; cards are conserved.`
  );
}

// ---------- announcements ----------
// (chat sender is the broadcaster's bot; see featureFlags.chatSenderId)

async function announce(chat, message) {
  if (!chat.enabled || !chat.broadcasterId || !message) return;
  await sendChatMessage({
    broadcasterId: chat.broadcasterId,
    senderId: chat.senderId ?? chat.broadcasterId,
    message,
  }).catch((e) => log.error('trade chat announce failed', e.message));
}

// ---------- offline helpers ----------

// Read pending offers (expired filtered).
export function listPendingOffers(opts = {}) {
  const store = loadStore();
  purgeExpired(store, opts.now ?? Date.now());
  return store.offers;
}

export function listCompletedTrades() {
  return loadStore().completed;
}
