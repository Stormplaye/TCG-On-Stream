// OBS browser-source overlay. Listens to /events (SSE) and renders packs.
const headline = document.getElementById('headline');
const cardsEl = document.getElementById('cards');
let clearTimer = null;
let loreAudio = null;

// User-provided cue. Put file at overlay/sounds/lore.mp3 (mp3/wav/ogg/webm/m4a/aac/flac; browser/OBS support dependent).
const LORE_SOUND_SRC = '/sounds/lore.mp3';

const RARITY_CLASS = {
  common: 'common',
  uncommon: 'uncommon',
  rare: 'rare',
  epic: 'epic',
  legendary: 'legendary',
  lore: 'lore',
};

function renderPack(evt) {
  headline.textContent = `${evt.user?.name ?? 'Someone'} opened a pack!`;
  cardsEl.innerHTML = '';
  cardsEl.classList.remove('showoff');
  clearShowoffSummary();
  if (!evt.soundSuppress && (evt.cards ?? []).some(isLoreCard)) playLoreSound();
  evt.cards.forEach((card, i) => {
    const el = document.createElement('div');
    el.className = `card ${RARITY_CLASS[card.rarity] ?? 'common'}${isFoilCard(card) ? ' foil' : ''}${isGhostCard(card) ? ' ghost' : ''}${isMisprintCard(card) ? ' misprint' : ''}`;
    el.style.animationDelay = `${i * 0.12}s`;
    const art = safeImageSrc(card.image);
    const artHtml = art
      ? `<img class="card-art" src="${art}" alt="${escapeHtml(card.name ?? '')}" />`
      : `<div class="card-art card-art-empty" aria-hidden="true"></div>`;
    const misprint = isMisprintCard(card);
    const rarityText = `${card.rarity ?? ''}${isFoilCard(card) ? ' · FOIL' : ''}${isGhostCard(card) ? ' · GHOST' : ''}${misprint ? ' · MISPRINT' : ''}`;
    const rarityHtml = misprint ? misprintText(rarityText) : escapeHtml(rarityText);
    const nameHtml = misprint ? misprintText(card.name ?? '') : escapeHtml(card.name ?? '');
    const typeHtml = misprint ? misprintText(card.type ?? '') : escapeHtml(card.type ?? '');
    el.innerHTML = `
      <div class="card-rarity">${rarityHtml}</div>
      ${artHtml}
      <div class="card-name">${nameHtml}</div>
      <div class="card-type">${typeHtml}</div>
      <div class="card-value">${cardAppleSlices(card)} apple slices</div>`;
    cardsEl.appendChild(el);
    fitCardName(el.querySelector('.card-name'));
  });
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    headline.textContent = '';
    cardsEl.innerHTML = '';
    cardsEl.classList.remove('showoff');
    clearShowoffSummary();
  }, 8000);
}

function renderShowoff(evt) {
  const name = evt.user?.name ?? evt.user?.login ?? 'Someone';
  const topFive = evt.topFiveCards ?? [];
  renderPack({ ...evt, type: 'pack', cards: topFive, user: evt.user, soundSuppress: true });

  headline.textContent = `${name} Shows Off!`;
  cardsEl.classList.add('showoff');
  clearShowoffSummary();

  const summary = document.createElement('div');
  summary.className = 'showoff-summary';
  summary.innerHTML = `
    <div><strong>${Number(evt.totalAppleSlices ?? evt.collectionValueAppleSlices ?? 0)}</strong> apple slices total</div>
    <div><strong>${Number(evt.cardsOpened ?? evt.totalOwned ?? 0)}</strong> cards opened</div>
    <div>${Number(evt.uniqueCards ?? 0)} unique · top ${topFive.length}/5</div>`;
  // Stats above cards, with headline; cards remain centered in #cards.
  cardsEl.parentNode.insertBefore(summary, cardsEl);
}

// Dynamically shrink card name to fit ONE line; never wrap. Keep readable min size.
function fitCardName(nameEl, maxPx = 17, minPx = 10) {
  if (!nameEl) return;
  nameEl.style.whiteSpace = 'nowrap';
  let size = maxPx;
  nameEl.style.fontSize = `${size}px`;
  // `transform` on misprint chars doesn't affect layout; `scrollWidth` catches no-wrap overflow.
  while (size > minPx && nameEl.scrollWidth > nameEl.clientWidth + 1) {
    size -= 0.5;
    nameEl.style.fontSize = `${size}px`;
  }
  nameEl.title = nameEl.textContent ?? '';
}

function clearShowoffSummary() {
  document.querySelectorAll('.showoff-summary').forEach((el) => el.remove());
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

function isMisprintCard(card) {
  return card?.misprint === true || card?.variant === 'misprint' || card?.variant?.includes?.('misprint') || card?.variants?.includes?.('misprint');
}

function isLoreCard(card) {
  return String(card?.rarity ?? '').toLowerCase() === 'lore';
}

// Play once per render if any Lore card appears. Same cue for real pack + individual preview.
function playLoreSound() {
  try {
    if (!loreAudio) loreAudio = new Audio(LORE_SOUND_SRC);
    loreAudio.currentTime = 0;
    const played = loreAudio.play();
    if (played?.catch) played.catch((err) => console.warn('Lore sound blocked:', err.message));
  } catch (err) {
    console.warn('Lore sound failed:', err.message);
  }
}

// Misprint: each character in rarity/name/type is slightly displaced in a random direction.
function misprintText(text) {
  return Array.from(String(text ?? '')).map((ch) => {
    const angle = Math.random() * Math.PI * 2;
    const amount = 0.04 + Math.random() * 0.05; // slight, in em
    const dx = Math.cos(angle) * amount;
    const dy = Math.sin(angle) * amount;
    return `<span class="misprint-char" style="--mx:${dx.toFixed(3)}em;--my:${dy.toFixed(3)}em">${escapeHtml(ch)}</span>`;
  }).join('');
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
    if (evt.type === 'showoff') renderShowoff(evt);
    if (evt.type === 'error') headline.textContent = `Redemption refunded: ${evt.message}`;
  } catch {
    /* ignore */
  }
};
