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
    el.className = `card ${RARITY_CLASS[card.rarity] ?? 'common'}`;
    el.style.animationDelay = `${i * 0.12}s`;
    el.innerHTML = `
      <div class="card-rarity">${card.rarity ?? ''}</div>
      <div class="card-name">${escapeHtml(card.name ?? '')}</div>
      <div class="card-type">${escapeHtml(card.type ?? '')}</div>`;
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
