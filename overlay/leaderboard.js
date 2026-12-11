// "Top Collection" leaderboard browser source (OBS).
// Served at http://localhost:3000/leaderboard.
// Updates with EVERY pack opened (SSE `type: "leaderboard"`), whether the top
// collector was dethroned or not; also re-renders on initial load and reconnect.
const rootEl = document.getElementById('leaderboard');
const titleEl = document.getElementById('title');
const nameEl = document.getElementById('name');
const packsEl = document.getElementById('packsOpened');
const uniqueEl = document.getElementById('uniqueCards');
const slicesEl = document.getElementById('appleSlices');
// Separate section: most valuable single card across the whole chat (not necessarily the top collector).
const topCardEl = document.getElementById('topCard');
const topCardNameEl = document.getElementById('topCardName');
const topCardMetaEl = document.getElementById('topCardMeta');
const topCardHolderEl = document.getElementById('topCardHolder');
const topCardValueEl = document.getElementById('topCardValue');
// Card of the week: most valuable per-copy pull in the rolling seven days; refreshed per pack.
const cardOfTheWeekEl = document.getElementById('cardOfTheWeek');
const cardOfTheWeekNameEl = document.getElementById('cardOfTheWeekName');
const cardOfTheWeekMetaEl = document.getElementById('cardOfTheWeekMeta');
const cardOfTheWeekHolderEl = document.getElementById('cardOfTheWeekHolder');
const cardOfTheWeekValueEl = document.getElementById('cardOfTheWeekValue');

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

function fmt(n) {
  const num = Number(n);
  return Number.isFinite(num) ? num.toLocaleString('en-US') : '0';
}

function render(evt) {
  const leader = evt?.leader ?? null;
  const title = evt?.title ?? 'Top Collection';
  titleEl.textContent = String(title).toUpperCase();

  renderTopCard(evt?.mostValuableCard ?? null); // independent of who is top collector
  renderCardOfTheWeek(evt?.cardOfTheWeek ?? null);

  if (!leader) {
    rootEl.classList.add('empty');
    nameEl.textContent = '—';
    packsEl.textContent = '0';
    uniqueEl.textContent = '0';
    slicesEl.textContent = '0';
    return;
  }

  rootEl.classList.remove('empty');
  nameEl.innerHTML = escapeHtml(leader.name ?? leader.userName ?? leader.userLogin ?? 'Unknown');
  packsEl.textContent = fmt(leader.packsOpened ?? 0);
  uniqueEl.textContent = fmt(leader.uniqueCards ?? 0);
  slicesEl.textContent = fmt(leader.totalAppleSlices ?? leader.appleSlices ?? 0);

  // Update fires every pack; pulse regardless of whether leadership changed.
  rootEl.classList.remove('pulse');
  void rootEl.offsetWidth; // restart CSS animation
  rootEl.classList.add('pulse');
  rootEl.classList.toggle('dethroned', evt?.leaderChanged === true);
  rootEl.dataset.leaderChanged = evt?.leaderChanged === true ? 'true' : 'false';
  rootEl.dataset.dethroned = evt?.dethroned === true ? 'true' : 'false';
}

// Most valuable single card owned anywhere across the chat (per-copy value; not count-weighted).
function renderTopCard(mv) {
  renderCardSection(mv, {
    sectionEl: topCardEl,
    nameEl: topCardNameEl,
    metaEl: topCardMetaEl,
    holderEl: topCardHolderEl,
    valueEl: topCardValueEl,
  });
}

// Most valuable per-copy card pulled in the last seven days; recomputed when a pack is opened.
function renderCardOfTheWeek(mv) {
  renderCardSection(mv, {
    sectionEl: cardOfTheWeekEl,
    nameEl: cardOfTheWeekNameEl,
    metaEl: cardOfTheWeekMetaEl,
    holderEl: cardOfTheWeekHolderEl,
    valueEl: cardOfTheWeekValueEl,
  });
}

function renderCardSection(mv, { sectionEl, nameEl, metaEl, holderEl, valueEl }) {
  if (!sectionEl) return;
  if (!mv) {
    sectionEl.classList.add('empty');
    nameEl.textContent = '—';
    metaEl.textContent = '';
    holderEl.textContent = '';
    valueEl.textContent = '0';
    return;
  }
  sectionEl.classList.remove('empty');
  nameEl.innerHTML = escapeHtml(mv.name ?? mv.id ?? 'Unknown');
  const meta = [];
  if (mv.rarity) meta.push(String(mv.rarity).toUpperCase());
  for (const v of variantTags(mv)) meta.push(v);
  metaEl.innerHTML = meta.map((m) => escapeHtml(m)).join(' · ');
  const holderName = mv.holder?.name ?? mv.holder?.userName ?? mv.holder?.userLogin ?? 'Unknown';
  holderEl.innerHTML = `held by <strong>${escapeHtml(holderName)}</strong>`;
  valueEl.textContent = fmt(mv.appleSlices ?? 0);
}

function variantTags(mv) {
  const variants = Array.isArray(mv.variants) ? mv.variants : String(mv.variant ?? '').split('+').filter(Boolean);
  const set = new Set(variants.map((v) => String(v).toLowerCase()));
  if (mv.foil === true) set.add('foil');
  if (mv.ghost === true) set.add('ghost');
  if (mv.misprint === true) set.add('misprint');
  if (mv.glitch === true) set.add('glitch');
  set.delete('normal');
  return [...set].map((v) => v.toUpperCase());
}

async function refresh() {
  try {
    const res = await fetch('/leaderboard.json', { cache: 'no-cache' });
    if (res.ok) render(await res.json());
  } catch {
    /* keep last render */
  }
}

// Initial paint
refresh();

const source = new EventSource('/events');
source.onopen = () => refresh(); // reconnect -> resync
source.onmessage = (e) => {
  try {
    const evt = JSON.parse(e.data);
    // Leaderboard event pushed after every pack opened (dethroned or not).
    if (evt.type === 'leaderboard') render(evt);
    // Belt & braces: if we only see a raw pack event, re-fetch fresh standings.
    else if (evt.type === 'pack') refresh();
  } catch {
    /* ignore */
  }
};
