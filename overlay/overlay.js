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
  secret: 'secret',
};

function renderPack(evt) {
  headline.textContent = `${evt.user?.name ?? 'Someone'} opened a pack!`;
  cardsEl.innerHTML = '';
  cardsEl.classList.remove('showoff');
  clearShowoffSummary();
  if (!evt.soundSuppress && (evt.cards ?? []).some(isSecretCard)) playLoreSound();
  evt.cards.forEach((card, i) => {
    const el = document.createElement('div');
    el.className = `card ${RARITY_CLASS[card.rarity] ?? 'common'}${isFoilCard(card) ? ' foil' : ''}${isGhostCard(card) ? ' ghost' : ''}${isMisprintCard(card) ? ' misprint' : ''}${isGlitchCard(card) ? ' glitch' : ''}`;
    el.style.animationDelay = `${i * 0.12}s`;
    const art = safeImageSrc(card.image);
    const artHtml = art
      ? `<img class="card-art" src="${art}" alt="${escapeHtml(card.name ?? '')}" />`
      : `<div class="card-art card-art-empty" aria-hidden="true"></div>`;
    const misprint = isMisprintCard(card);
    const rarityText = `${card.rarity ?? ''}${isFoilCard(card) ? ' · FOIL' : ''}${isGhostCard(card) ? ' · GHOST' : ''}${misprint ? ' · MISPRINT' : ''}${isGlitchCard(card) ? ' · GLITCH' : ''}`;
    const rarityHtml = misprint ? misprintText(rarityText) : escapeHtml(rarityText);
    const nameHtml = misprint ? misprintText(card.name ?? '') : escapeHtml(card.name ?? '');
    const typeHtml = misprint ? misprintText(card.type ?? '') : escapeHtml(card.type ?? '');
    // Optional artist credit. Absent/empty/whitespace -> no line (defaults to current look). Not misprinted.
    const artist = typeof card.artist === 'string' ? card.artist.trim() : '';
    // Artist credit OVERLAYS the art (bottom scrim); does NOT add a flex line or shrink the art window.
    const artistHtml = artist
      ? `<div class="card-artist"><span class="card-artist-label">Artist</span> ${escapeHtml(artist)}</div>`
      : '';
    const artBlock = `<div class="card-art-wrap">${artHtml}${artistHtml}</div>`;
    el.innerHTML = `
      <div class="card-rarity">${rarityHtml}</div>
      ${artBlock}
      <div class="card-name">${nameHtml}</div>
      <div class="card-type">${typeHtml}</div>
      <div class="card-value">${cardAppleSlices(card)} apple slices</div>`;
    cardsEl.appendChild(el);
    fitCardName(el.querySelector('.card-name'));
  });
  clearTimeout(clearTimer);
  const CLEAR_DELAY_MS = 7500;
  const FADE_MS = 500;
  clearTimer = setTimeout(() => startFadeOut(FADE_MS), CLEAR_DELAY_MS);
}

function startFadeOut(fadeMs = 500) {
  headline.classList.add('fading-out');
  cardsEl.classList.add('fading-out');
  document.querySelectorAll('.showoff-summary').forEach((el) => el.classList.add('fading-out'));
  setTimeout(() => {
    headline.textContent = '';
    headline.classList.remove('fading-out');
    cardsEl.innerHTML = '';
    cardsEl.classList.remove('showoff', 'fading-out');
    clearShowoffSummary();
  }, fadeMs);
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
    <div class="showoff-stats">
      <div class="stat"><strong>${Number(evt.totalAppleSlices ?? evt.collectionValueAppleSlices ?? 0)}</strong><span>apple slices total</span></div>
      <div class="stat"><strong>${Number(evt.cardsOpened ?? evt.totalOwned ?? 0)}</strong><span>cards opened</span></div>
      <div class="stat"><strong>${Number(evt.variantInstancesCollected ?? 0)} / ${Number(evt.variantInstancesPossible ?? 0)}</strong><span>cards collected including variants + stacks</span></div>
      <div class="stat"><strong>${Number(evt.uniqueCards ?? 0)}</strong><span>unique · top ${topFive.length}/5</span></div>
    </div>`;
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

function isGlitchCard(card) {
  return card?.glitch === true || card?.variant === 'glitch' || card?.variant?.includes?.('glitch') || card?.variants?.includes?.('glitch');
}

function isSecretCard(card) {
  return String(card?.rarity ?? '').toLowerCase() === 'secret';
}

// Play once per render if any Secret card appears. Same cue for real pack + individual preview.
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

// Peer-to-peer trade: show the two swapped cards + who traded with whom.
function renderTrade(evt) {
  const a = evt.proposer?.name ?? evt.proposer?.login ?? 'Someone';
  const b = evt.target?.name ?? evt.target?.login ?? 'someone';
  const gave = evt.proposerGave?.card ? [evt.proposerGave.card] : [];
  const got = evt.targetGave?.card ? [evt.targetGave.card] : [];
  renderPack({ ...evt, type: 'pack', cards: [...gave, ...got], user: { name: `${a} ↔ ${b}` }, soundSuppress: true });
  headline.textContent = `${a} traded with ${b}!`; // renderPack sets headline first; override
}

// Misprint: each character in rarity/name/type is slightly displaced in a random direction.
// Words stay intact: wrap chars in .misprint-word { white-space: nowrap; }.
function misprintText(text) {
  const tokens = String(text ?? '').match(/\s+|[^\s]+/gu) ?? [];
  return tokens.map((token) => {
    if (/^\s+$/.test(token)) return escapeHtml(token); // whitespace remains breakable between words
    const chars = Array.from(token).map((ch) => {
      const angle = Math.random() * Math.PI * 2;
      const amount = 0.04 + Math.random() * 0.05; // slight, in em
      const dx = Math.cos(angle) * amount;
      const dy = Math.sin(angle) * amount;
      return `<span class="misprint-char" style="--mx:${dx.toFixed(3)}em;--my:${dy.toFixed(3)}em">${escapeHtml(ch)}</span>`;
    }).join('');
    return `<span class="misprint-word">${chars}</span>`;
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
    if (evt.type === 'trade') renderTrade(evt);
    if (evt.type === 'error') headline.textContent = `Redemption refunded: ${evt.message}`;
  } catch {
    /* ignore */
  }
};
