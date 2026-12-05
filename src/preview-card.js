import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ports } from './config.js';
import { loadCardPool } from './cards/pool.js';
import { appleSlicesForCard } from './cards/value.js';
import { variantsOf, withVariants } from './cards/variants.js';
import { createOverlayServer } from './server.js';

// Individual-card preview. No Twitch, no inventory mutation.
// `npm run preview-card -- --id c001 --rarity legendary --variant foil+ghost+misprint` (+ `--glitch`)
const __dirname = dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));

async function main() {
  const port = Number(args.port ?? process.env.PORT ?? ports.overlayPort ?? 3000);
  const pool = loadCardPool();
  const base =
    pool.find((c) => c.id === args.id) ??
    pool.find((c) => c.name === args.name) ??
    pool[0];

  let card = { ...base };
  if (args.name) card.name = args.name;
  if (args.displayName ?? args['display-name']) card.name = args.displayName ?? args['display-name'];
  if (args.type) card.type = args.type;
  if (args.rarity) card.rarity = args.rarity;
  if (args.artist !== undefined) card.artist = String(args.artist); // optional artist credit; '' -> no line
  if (args.image !== undefined) card.image = args.image;
  if (args.set) card.set = args.set;

  const variants = new Set(variantsOf(card));
  if (args.all) {
    variants.add('foil');
    variants.add('ghost');
    variants.add('misprint');
    variants.add('glitch'); // `--all` adds glitch too; `--all` is a preview convenience to see the full stack
  }
  for (const v of parseVariants(args.variant ?? args.variants ?? '')) variants.add(v);
  if (args.foil === true || args.foil === 'true') variants.add('foil');
  if (args.ghost === true || args.ghost === 'true') variants.add('ghost');
  if (args.misprint === true || args.misprint === 'true') variants.add('misprint');
  if (args.glitch === true || args.glitch === 'true') variants.add('glitch');

  card = withVariants(card, [...variants]);

  const sliceOverride = args.appleSlices ?? args['apple-slices'] ?? args.apple_slices;
  if (sliceOverride !== undefined && Number.isFinite(Number(sliceOverride))) {
    card.appleSlices = Number(sliceOverride);
    card.baseAppleSlices = Number(sliceOverride); // base before variant multipliers
  }

  card.appleSlices = appleSlicesForCard(card);

  const payload = {
    type: 'pack',
    redemptionId: 'preview-card',
    user: { name: 'Preview', login: 'preview' },
    reward: null,
    cards: [card], // ONE card, exactly how it renders in a pack slot
    packAppleSlices: card.appleSlices,
    totalOwned: 1,
    cardsOpened: 1,
    totalAppleSlices: card.appleSlices,
    uniqueCards: 1,
    mostValuableCard: card,
  };

  const overlay = createOverlayServer({ port, overlayDir: join(__dirname, '..', 'overlay') });
  await overlay.listen();
  console.log(`\nIndividual card preview: http://localhost:${port}/overlay`);
  console.log('OBS Browser Source URL (same): http://localhost:' + port + '/overlay');
  console.log('No Twitch; no inventory changes. Press Ctrl+C to stop.\n');
  overlay.broadcast(payload); // server replays last event to SSE clients on connect
}

function parseVariants(raw) {
  return String(raw ?? '')
    .split(/[+\s,]+/)
    .map((v) => v.trim().toLowerCase())
    .filter((v) => ['foil', 'ghost', 'misprint', 'glitch'].includes(v));
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

main().catch((err) => {
  console.error('preview-card failed:', err.message);
  process.exit(1);
});
