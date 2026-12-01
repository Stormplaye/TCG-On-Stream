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
