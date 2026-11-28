// OBS browser-source overlay. Listens to /events (SSE) and renders packs.
const headline = document.getElementById('headline');
const cardsEl = document.getElementById('cards');
let clearTimer = null;

const RARITY_CLASS = {
  common: 'common',
  uncommon: 'uncommon',
  rare: 'rare',
  epic: 'epic',
  legendary: 'legendary',
};

function renderPack(evt) {
  headline.textContent = `${evt.user?.name ?? 'Someone'} opened a pack!`;
  cardsEl.innerHTML = '';
  evt.cards.forEach((card, i) => {
    const el = document.createElement('div');
    el.className = `card ${RARITY_CLASS[card.rarity] ?? 'common'}${isFoilCard(card) ? ' foil' : ''}${isGhostCard(card) ? ' ghost' : ''}`;
    el.style.animationDelay = `${i * 0.12}s`;
    const art = safeImageSrc(card.image);
    const artHtml = art
      ? `<img class="card-art" src="${art}" alt="${escapeHtml(card.name ?? '')}" />`
      : `<div class="card-art card-art-empty" aria-hidden="true"></div>`;
    el.innerHTML = `
      <div class="card-rarity">${escapeHtml(card.rarity ?? '')}${isFoilCard(card) ? ' · FOIL' : ''}${isGhostCard(card) ? ' · GHOST' : ''}</div>
      ${artHtml}
      <div class="card-name">${escapeHtml(card.name ?? '')}</div>
      <div class="card-type">${escapeHtml(card.type ?? '')}</div>
      <div class="card-value">${cardAppleSlices(card)} apple slices</div>`;
    cardsEl.appendChild(el);
  });
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    headline.textContent = '';
    cardsEl.innerHTML = '';
  }, 8000);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

function cardAppleSlices(card) {
  const n = Number(card?.appleSlices ?? card?.apple_slices ?? card?.value);
  return Number.isFinite(n) ? n : '';
}

function isFoilCard(card) {
  return card?.foil === true || card?.variant === 'foil' || card?.variant?.includes?.('foil') || card?.variants?.includes?.('foil');
}

function isGhostCard(card) {
  return card?.ghost === true || card?.variant === 'ghost' || card?.variant?.includes?.('ghost') || card?.variants?.includes?.('ghost');
}

// Only allow safe image sources: site-local "/...", http(s), or data:image/*.
function safeImageSrc(raw) {
  if (!raw) return '';
  const url = String(raw).trim();
  if (!url) return '';
  if (url.startsWith('/')) return escapeHtml(url); // served by our local server (e.g. /art/c001.png)
  if (url.startsWith('http://') || url.startsWith('https://')) return escapeHtml(url);
  if (url.startsWith('data:image/')) return escapeHtml(url);
  return '';
}

const source = new EventSource('/events');
source.onmessage = (e) => {
  try {
    const evt = JSON.parse(e.data);
    if (evt.type === 'pack') renderPack(evt);
    if (evt.type === 'error') headline.textContent = `Redemption refunded: ${evt.message}`;
  } catch {
    /* ignore */
  }
};
