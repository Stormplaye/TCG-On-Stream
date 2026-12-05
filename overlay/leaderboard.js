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
  if (!topCardEl) return;
  if (!mv) {
    topCardEl.classList.add('empty');
    topCardNameEl.textContent = '—';
    topCardMetaEl.textContent = '';
    topCardHolderEl.textContent = '';
    topCardValueEl.textContent = '0';
    return;
  }
  topCardEl.classList.remove('empty');
  topCardNameEl.innerHTML = escapeHtml(mv.name ?? mv.id ?? 'Unknown');
  const meta = [];
  if (mv.rarity) meta.push(String(mv.rarity).toUpperCase());
  if (mv.type) meta.push(mv.type);
  for (const v of variantTags(mv)) meta.push(v);
  topCardMetaEl.innerHTML = meta.map((m) => escapeHtml(m)).join(' · ');
  const holderName = mv.holder?.name ?? mv.holder?.userName ?? mv.holder?.userLogin ?? 'Unknown';
  topCardHolderEl.innerHTML = `held by <strong>${escapeHtml(holderName)}</strong>`;
  topCardValueEl.textContent = fmt(mv.appleSlices ?? 0);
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
