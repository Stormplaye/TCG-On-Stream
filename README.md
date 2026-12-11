# Twitch Digital Packs (channel-points → random digital cards)

A small Node.js (ESM, Node 20+) framework that lets viewers spend **Twitch channel points**
on a custom reward to open a **random digital card pack**. On each redemption it picks
cards server-side, stores per-viewer inventory, announces results in chat, shows a
pack-opening animation on an **OBS browser-source overlay**, and marks the redemption
**fulfilled** (or **cancels/refunds** it on error).

## Requirements

- **Node.js 20+** and npm.
- A **Twitch Developer app**: https://dev.twitch.tv/console/apps (note Client ID + Secret;
  redirect URL can be `http://localhost:3000`, unused by the device-code flow we use).
- **The broadcaster must be Twitch Affiliate or Partner** — channel points only exist on
  Affiliate/Partner channels. Points are per-channel and can't be shared across streams.
- A **user access token for the broadcaster** with scope `channel:manage:redemptions`
  (and `user:write:chat` if `ENABLE_CHAT=true`). `npm run auth` obtains it.
- **Only the app that creates a reward can manage it** (read redemptions / settle them),
  matched by client ID. Rewards made by hand in the dashboard can't be managed via API.

## Setup

```sh
npm install
cp .env.example .env        # fill in TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET
npm run auth                # device-code OAuth; saves data/tokens.json (gitignored)
npm run setup-reward        # creates/reuses Open Pack + Show Off + Set Pack rewards
npm start                   # connect EventSub + start overlay
```

- OBS: add a **Browser Source** pointing at `http://localhost:3000/overlay`.
- OBS **"Top Collection" leaderboard**: add a **Browser Source** pointing at `http://localhost:3000/leaderboard`. See below.
- Edit your card pool in `data/cards.json` (see schema below).
- Redeem the reward in chat to test.

## Offline test (no Twitch account)

```sh
npm run simulate            # injects a fake redemption through the same handler (dryRun)
```

It does NOT call Twitch; it verifies pack RNG + inventory and prints emitted events.

## Card pool schema (`data/cards.json`)

```json
[
  { "id": "c001", "name": "Static Spark", "rarity": "common",
    "set": "Genesis", "type": "Spell", "image": "", "appleSlices": 2,
    "artist": "YourArtistName" }
]
```

`image` is optional. Use `""` (no art), a site-local path like `/art/c001.png` placed in `overlay/art/`, an `http(s)://` URL, or a `data:image/...` URI. Supported types include PNG, JPEG, GIF, WebP, AVIF, SVG.

**Artist credit (`artist`, optional).** A free-form string like `appleSlices`. **Absent / `""` / whitespace -> no artist line; card looks exactly as before (default).** If non-empty, an **`Artist <name>`** credit renders **as an overlay scrim at the bottom of the art window** (`.card-artist`, `position:absolute`, `pointer-events:none`, `z-index:2`, `overflow-wrap:anywhere`; HTML-escaped; **not** affected by misprint; still under ghost invert / foil / glitch; not counted in `mostValuableCard` ranking or any value). **It does NOT shrink the art window or add layout space**: `.card-art`/`.card-art-wrap` keep their fixed size, art is NOT squished, and **artist credit adds no layout space** (card height is otherwise as below). The art element is wrapped in **`.card-art-wrap`** (`aspect-ratio: 2 / 1`, `height:auto`, `flex:0 0 auto`, `width:100%`, `overflow:hidden`; `.card-art` `flex:1 1 auto; height:100%; margin:0`); the scrim sits inside the wrapper. **`.card-art` original sizing preserved; empty-art case still shows artist over `.card-art-empty`.** (See `object-fit` note below.) (`.card-art-empty` `box-sizing`/`height`/`width` set so it fills wrap.) Short-height OBS media adjusts `.card-art-wrap` + `.card-artist`. `artist` is **carried through** `loadCardPool` -> `buildPack` -> emitted card -> `grantCards` inventory (`owned`, `cardsById`, `mostValuableCard`, leaderboard `mostValuableCard`) -> **trading** (`swapCards` preserves it; not part of `cardKey`, so it doesn't affect identity/conservation) -> `npm run preview-card -- --artist "Name"` (CLI override; `--artist ""` clears). **No value/rarity/RNG change.**

**Art is not squished, not cropped, no dead space.** All art is **2:1**, so `.card-art-wrap` sets **`aspect-ratio: 2 / 1`** matching the art, `width:100%`, `height:auto`, `flex:0 0 auto`, `overflow:hidden`. `.card-art` uses **`object-fit: cover; object-position: center`** (was `object-fit: fill`, which stretched art; `object-fit: contain` letterboxed with bars). Window aspect == art aspect -> **no distortion + no black bars + no cropping + no dead space + no squish**; art **fully shown + fills**. The art window **scales with card width** and is **a little taller** (window height = width/2; previously fixed `84px`; **not shrunk on short-height OBS**); **the card extends upward** (OBS `#cards justify-content:flex-end`, `.card` `min-height`, `flex`). **Rounded edges kept** (`.card` `12px`, `.card-art-wrap`/`.card-art` `8px`, `overflow:hidden`, `.card-artist` `0 0 8px 8px`). Window size is otherwise unaffected by artist credit. (`object-fit`/aspect needs art actually 2:1; off-ratio art would crop with `cover`.)

**Value in apple slices.** `appleSlices` is optional. If present it overrides the rarity default; otherwise values come from `src/cards/value.js`. Defaults: `common` = **1**, `uncommon` = **4**, `rare` = **8**, `epic` = **24**, `legendary` = **74**, **`secret` = 168** (`secret` rarity above legendary; unknown rarities fall back to `common` = 1). Legacy `apple_slices` / `value` are also read. `rarity` drives pack weighting separately. Defaults (in `src/cards/pack.js`):
`common 70, uncommon 20, rare 8, epic 1.5, legendary 0.5, secret 0.2858617473718539`. **`secret` is exceedingly rare; rarer than `legendary`**; requires a `"rarity": "secret"` pool card. `PREMIUM_RARITIES` includes `secret`.
Pack size = `PACK_SIZE` (5). `GUARANTEE_PREMIUM=true` upgrades last slot if no premium.
Randomness is **server-side** `crypto.randomInt`; no duplicates within a pack when pool allows.

### Variant cards — Foil

Foil is a **variant**, not a separate base card. `src/cards/variants.js` + `src/cards/pack.js`:

- **At least one foil in every pack.** `buildPack(..., { foilGuaranteed: true })` is default. Applied after rarity draws/premium; rarity still works. (If `PACK_SIZE=0`, no pack.)
- **Additional foil cards beyond the first are incrementally more rare.** Let `k` = foil count. `k>=1`. `extra=k-1`. Weight for `extra=0` is `1`; `extra=n` is `FOIL_EXTRA_BASE_WEIGHT * FOIL_EXTRA_RARITY_FALLOFF^(n-1)` (`0.25`, `0.5` defaults in `src/cards/pack.js`). `k` capped at pack size. Which slots become foil is shuffled.
- **Value:** foil **multiplies card value by 2x**. `appleSlicesForCard()` returns `baseAppleSlices * 2`. `appleSlices` on emitted/stored card is final; `baseAppleSlices` preserves pre-foil. A normal `common` = 1 → foil `common` = **2**; `legendary` = 74 → foil `legendary` = **148**.
- **Flair:** `variant: "foil"`, `foil: true`, `baseCardId`, same `id`, same image/rarity/name. Overlay adds `.card.foil`; `::after { inset: 0; }` full-face shiny colorful animated overlay (`overlay/overlay.css`).
- **Inventory:** variants tracked separately. `cardKey()` => `id` / `id:foil` / `id:ghost` / `id:foil+ghost`. Compact `owned` has one entry per key with `count`, `acquiredAt` first time, `lastAcquiredAt`; `cardCounts`, `cardsById`, `uniqueCards`, totals use key.
- Raw pool cards can include `"variant": "foil", "foil": true`, but generated foils are created automatically.

### Variant cards — Ghost

Ghost is a **separate stackable variant**, not a separate base card. `src/cards/variants.js` + `src/cards/pack.js`:

- **No ghost guaranteed.** Default ghost is applied after foil; `P(ghost in pack) < 1`.
- **Slightly rarer than getting two foils in a pack.** per-slot independent: `P(ghost per slot) = P(exactly two foils in pack) * GHOST_RARITY_FACTOR / packSize`, default `GHOST_RARITY_FACTOR = 0.8`. Per-card P(ghost) is preserved; pack `P(≥1 ghost) = 1-(1-pSlot)^packSize`; `ghostPackProbability` returns the raw scalar, `ghostSlotProbability` the per-slot p. No ghost guaranteed. PER-SLOT independent ghost (no one-max-per-pack cap; multiple ghosts per pack possible). (`applyGhost(..., rarityFactor)` / `opts.ghostRarityFactor`.)
- **Value:** ghost **multiplies card value by 8x**. `appleSlicesForCard()` returns `baseAppleSlices * (foil ? 2 : 1) * (ghost ? 8 : 1)`. **Multipliers stack.**
- **Foil ghost is possible.** Ghost slot choice happens after foil; a foil card can become ghost. Representation keeps both booleans and array.
- **Flair:** `variant: "ghost"`, `ghost: true`, `baseCardId`, same id/name/rarity/image. **Colors inverted across entire card** via `.card.ghost { filter: invert(100%); }` in `overlay/overlay.css`. Includes art, borders, text, rarity, foil overlay.
- **Stackable representation:** `variants: ["foil","ghost"]`, `variant: "foil+ghost"`, `foil: true`, `ghost: true`. `variantKey()` returns `normal`, `foil`, `ghost`, `foil+ghost`.
- **Inventory key:** `cardKey()` => `id`, `id:foil`, `id:ghost`, `id:foil+ghost`. `cardsById` includes `variants`, `foil`, `ghost`, `appleSlices`. Raw pool `"variant": "ghost"` / `"ghost": true` supported.
- **Value examples:** normal `common`=1; foil=2; ghost=8; **foil+ghost=16**. `legendary`=74; foil=148; ghost=592; foil+ghost=1184.

### Variant cards — Misprint

Misprint is **third stackable variant**, not a separate base card. `src/cards/variants.js` + `src/cards/pack.js`:

- **No misprint guaranteed.** No minimum.
- **Exceedingly rare; rarer than foil+ghost.** per-slot independent: `P(misprint per slot) = P(foil+ghost scalar) * MISPRINT_RARITY_FACTOR / packSize`, default `MISPRINT_RARITY_FACTOR = 0.11844131531281576`. Per-card P(misprint) preserved; `misprintPackProbability` returns raw scalar, `misprintSlotProbability` per-slot p. Multiple misprints per pack possible (no one-max-per-pack cap). Applied after foil+ghost. `P(foil+ghost+misprint on one card) > 0` when `P(foil+ghost)>0`, though incredibly unlikely. **Foil + misprint + ghost all at once is entirely possible.**
- **Value:** misprint **multiplies card value by 200x**. `appleSlicesForCard()` returns `baseAppleSlices * (foil ? 2 : 1) * (ghost ? 8 : 1) * (misprint ? 200 : 1)`. **Multipliers stack.** foil+ghost+misprint = **3200x**. Ghost base=1→foil ghost misprint **3200**; legendary=74→foil ghost misprint **236800**.
- **Flair:** `variant: "misprint"`, `misprint: true`, `baseCardId`, same id/name/rarity/image. **Each character in `name`, `type`, and `rarity` is slightly displaced in a random direction** (`overlay/overlay.js` `misprintText`, CSS `.card.misprint .misprint-char { transform: translate(...); }`). Art itself isn't displaced. 
- **Stackable representation:** `variants` array. `variantKey` returns e.g. `foil+ghost+misprint`. `.card.foil.ghost.misprint`. Inventory `id:foil+ghost+misprint`. Raw pool `"variant": "misprint"` / `"misprint": true` supported.
- `applyMisprint(..., ghostRarityFactor, misprintRarityFactor)` / `buildPack(..., { misprintRarityFactor })`.

### Variant cards — Glitch

Glitch is a **fourth stackable variant**, not a separate base card. `src/cards/variants.js` + `src/cards/pack.js`. **Same id/name/rarity/image; can stack with foil, ghost, misprint.**

- **IN PACK ROTATION.** `buildPack` rolls glitch last (after foil+ghost+misprint), per-slot independent, **no guarantee**, no one-max-per-pack cap; `applyGlitch(...)`. Also applies when a card explicitly carries it (raw pool `"glitch": true`, key `id:glitch`, `--glitch`, `--all`). `opts.glitchRarityFactor`.
- **LEVEL PLAYING FIELD WITH MISPRINT.** **`P(>=1 glitch in pack) ~= 1/100`** + **100x** vs misprint **`P(>=1 in pack)=1/200`** + **200x** => **half as rare, half as valuable**; roughly equal apple-slice contribution. **`GLITCH_RARITY_FACTOR = 0.01`** (per-slot `glitchSlotProbability(size) = 0.01 / packSize`, ~0.002 at size 5; `glitchSlotProbability`); rarer than ghost (~1/7.8 pack). **Not exactly equal** due to per-slot independence + stacking + application order; measured (Monte Carlo, N=500k, common pool): misprint marginal ~1.54/pack vs glitch ~1.53/pack (ratio ~0.996). Tunable via `opts.glitchRarityFactor`.
- **Value:** glitch **multiplies card value by 100x**. `appleSlicesForCard()` returns `baseAppleSlices * (foil ? 2 : 1) * (ghost ? 8 : 1) * (misprint ? 200 : 1) * (glitch ? 100 : 1)`. **Multipliers stack.** glitch `common`=100; foil+glitch=200; +ghost=800; +misprint=320000; **foil+ghost+misprint+glitch = 320000x**; `GLITCH_VALUE_MULTIPLIER`.
- **Flair:** `variant: "glitch"`, `glitch: true`, `baseCardId`, same id/name/rarity/image. `.card.glitch`. `· GLITCH` rarity tag. **Scanlines + faint pink/cyan tint + horizontal slice tearing + flicker + RGB text fringing** on `name`/`type`/`rarity`; **artwork + name + type stay readable; apple-slice value stays clean**. Pure CSS, no extra markup. Deliberately does **NOT** set `filter` on `.card` (won't clobber `.card.ghost { filter: invert(100%) }`), does **NOT** use `::after` (foil owns `.card::after`; glitch uses `::before`, z-index 7), animates `::before` + inner `.card-art`/`.card-name` only (not `.card` `pop`); `prefers-reduced-motion` disables motion. Stacks with `.foil`/`.ghost`/`.misprint`. (A true per-channel RGB split of artwork would need SVG `feColorMatrix` or duplicated layers; current = chromatic fringing + tearing.)
- **Stackable representation:** `variants` array includes `glitch`. `variantKey` sorted. Inventory key `id:glitch`, `id:foil+ghost+glitch+misprint`, ... (`normalizeCardKey`; trade `KNOWN_VARIANTS`). `glitch` boolean in inventory/cardsById. `withVariants`, `makeGlitch`, `isGlitch`. `ALL_VARIANT_COMBINATIONS` showoff = **16** (`2^4` + normal).
- `npm run preview-card -- --id c001 --glitch` / `--variant ...+glitch` / `--all`. `--all` adds glitch; glitch is in pack rotation.

### Individual card preview

**No Twitch; no inventory mutation.** `npm run preview-card`. Starts same overlay server; `http://localhost:3000/overlay`. OBS Browser Source can use same URL. Prints card exactly in one slot. Replays latest SSE event to clients that connect after broadcast.

Examples (verbatim; replace `c001` with real id):

```powershell
npm run preview-card -- --id c001
npm run preview-card -- --id c001 --rarity legendary
npm run preview-card -- --id c001 --rarity secret
npm run preview-card -- --id c001 --rarity legendary --variant foil+ghost+misprint
npm run preview-card -- --id c001 --variants foil,ghost,misprint
npm run preview-card -- --id c001 --all                  # foil+ghost+misprint+glitch
npm run preview-card -- --id c001 --glitch               # glitch variant
npm run preview-card -- --id c001 --rarity legendary --all --appleSlices 10
npm run preview-card -- --id c001 --port 3001
```

Flags: `--id`, `--name`, `--display-name`, `--type`, `--rarity`, `--set`, `--image`, `--artist`, `--appleSlices`/`--apple-slices`, `--variant`, `--variants`, `--foil`, `--ghost`, `--misprint`, `--glitch`, `--all`, `--port`. `--appleSlices` is **base before variant multipliers**; final `appleSlices` prints effect. Not writing `data/inventory.json`.

### Show Off channel-points reward

`npm run setup-reward` creates **three** app-owned rewards. `npm start` subscribes once to `channel.channel_points_custom_reward_redemption.add` **without `reward_id`**, then routes:

- **Open Pack** (`REWARD_TITLE`, default `Open Pack`, `REWARD_COST`, default **500** Twitch channel points). `REWARD_PROMPT` default `Open {packSize}-card pack. Collect {cardCount} base cards. Variants can stack: foil, ghost, misprint, glitch.`; `{cardCount}`=`loadCardPool().length`, `{packSize}`=`PACK_SIZE`, Twitch 200-char cap. → `processRedemption()` opens random pack, grants inventory.
- **Set Pack** (third, separate redeem; see below).
- **Show Off** (`SHOWOFF_REWARD_TITLE`, default **`Show Off`** two words, `SHOWOFF_REWARD_COST`, default **20** Twitch channel points, `SHOWOFF_REWARD_PROMPT`) → `processShowoff()`. **No pack; no inventory mutation.** Unrelated rewards ignored. `data/showoff-reward.json`; scope `channel:manage:redemptions`; redemption settled `FULFILLED` or `CANCELED` refund. Same idempotency + optional chat. Not a chat command; it's a Twitch channel-points reward.

`npm run setup-reward` creates/reuses all three. Showoff redeemer's `event.user_id` reads `getCollectionSummary`. Emits `type: "showoff"` to overlay + chat. Overlay renders **5 most valuable cards** + total + opened. `src/showoff.js`, `topFiveMostValuable()`, `.showoff-summary`.

```json
{
  "type": "showoff",
  "user": { "id": "...", "login": "...", "name": "..." },
  "topFiveCards": [],
  "mostValuableCard": null,
  "totalAppleSlices": 0,
  "collectionValueAppleSlices": 0,
  "cardsOpened": 0,
  "totalOwned": 0,
  "uniqueCards": 0,
  "hasCards": false
}
```

- **Top five:** `owned` sorted by **per-copy `appleSlices` desc**, tie **most recently pulled** (`lastPulledAt`, then `lastAcquiredAt`, then `acquiredAt`) first, then `key`; `count` duplicates don't make a card "more valuable"; `slice(0,5)`. `appleSlices` recomputed. Empty collection → `[]`.
- **Collection value:** `totalAppleSlices` = `sum(count * appleSlices)`. aliases `collectionValueAppleSlices`,`valueAppleSlices`. Includes foil/ghost/misprint multipliers, duplicates.
- **Cards opened:** `cardsOpened` total copies; duplicates count. `totalOwned` alias. `uniqueCards`. No inventory changes.

```powershell
npm run setup-reward
npm start
# Twitch redeem "Show Off"
```

### Set Pack channel-points reward (third redeem, set-filtered packs)

A **third, separate app-owned reward**. `npm run setup-reward` creates it; `npm start` routes its redemptions separately from Open Pack / Show Off. Redeeming it opens a pack containing **ONLY cards from one chosen set**.

- **Which cards count as "one set"**: the **first three letters of each card's `id`** (e.g. `GENc001` → `GEN`, `GENl001` → `GEN`). It does **not** use the free-form `card.set` field. Cards whose id doesn't start with the selected 3-letter prefix are excluded.
- **Which set**: set `SET_PACK_PREFIX` manually (first 3 letters; case-insensitive; `GEN`, `gen`, `GENESIS` → `GEN`). Default `GEN`. **Change it in `.env` + restart** (`npm run setup-reward` re-reads it to update the reward prompt + `{cardCount}`). Unknown/empty prefix → no matching cards → pack can't be built → redemption **`CANCELED`/refunded** + `type:"error"`.
- **Reward**: `SET_REWARD_TITLE` default **`Set Pack`**, `SET_REWARD_COST` default **500**, `SET_REWARD_PROMPT` default `Open {packSize}-card pack with only {set} cards. Collect {cardCount} {set} cards. Variants can stack: foil, ghost, misprint, glitch.`. Prompt placeholders `{packSize}`, `{cardCount}` (**cards in the filtered set**), `{set}`/`{prefix}`. Stored `data/set-pack-reward.json`. `src/twitch/rewards.js` `ensureSetPackReward()`.
- **All regular pack-opening rules apply as normal**, just on the filtered pool: `PACK_SIZE`, rarity weights (`DEFAULT_RARITY_WEIGHTS`), `GUARANTEE_PREMIUM`, **at least one foil per pack** (`foilGuaranteed`), ghost, misprint, apple-slice values, no in-pack duplicate base ids when the filtered pool allows, secure RNG; then `grantCards()` inventory (variants stack; `packsOpened`++; same `type:"pack"` + `type:"leaderboard"` events; same `FULFILLED`/`CANCELED`, idempotency, optional chat). Pool smaller than `PACK_SIZE` allows in-pack repeats. Emitted event adds `setPrefix`.
- **No pool changes**: card `id` prefixes in `data/cards.json` decide sets; nothing rewrites `card.set`. `src/cards/pool.js` `cardIdPrefix` / `filterPoolByPrefix` / `normalizeSetPrefix` / `ID_PREFIX_LENGTH=3`. `processRedemption(event, { ..., setPrefix })`.
- `SET_PACK_PREFIX` only affects this reward; normal **Open Pack** still uses the full pool.

```powershell
npm run setup-reward
npm start
# Twitch redeem "Set Pack"; set SET_PACK_PREFIX=GEN (or another 3-letter id prefix) in .env
```

### Card trading (peer-to-peer, mutual consent)

Viewers can **trade cards with each other** over Twitch chat. Trading is strictly
**non-monetary** (no channel-point or currency exchange; cards are conserved), requires
**mutual consent**, and is processed on the **same serial queue** as pack openings so
inventory can't be mutated concurrently.

- **Chat commands** (prefix `TRADE_COMMAND`, default `!trade`; `@` on usernames optional;
  matching case-insensitive). Requires the **`user:read:chat`** scope (re-run `npm run auth`)
  - app subscribes to Twitch **`channel.chat.message`** EventSub; announcements need
  `ENABLE_CHAT` + `user:write:chat`. `TRADE_ENABLED=true` (kill switch), `TRADE_ANNOUNCE_CHAT=true`.
- **Card references** can be the inventory `cardKey` **or the card NAME**. Keys: `c001`, `c001:foil`, `c001:ghost`,
  `c001:misprint`, `c001:foil+ghost`, `c001:foil+ghost+misprint`, ... (variant order/case insensitive; exact variant
  must match - you can't trade a foil you don't own). Names: `Static Spark`, `Static Spark:foil`, ... (name
  case-insensitive, whitespace-collapsed; optional variant suffix; **id key wins** if a name collides with a key;
  **ambiguous names** matching >1 owned card are rejected with the matching keys listed). Names with spaces
  work in chat (`!trade @bob Static Spark for Ember Wisp`). Optional copy count `*N`, e.g. `c001*2`, `Static Spark*2`.
  `src/trade.js` `resolveCardReference()`.
- **Flow**: `!trade @user GIVE for WANT` -> pending offer (nothing moves; sep. aliases `->`,`=>`,`swap`;
  `!trade offer ...`; re-offering to the same user replaces your pending one). Target:
  `!trade accept @user` / `!trade decline @user`. Proposer: `!trade cancel @user`. `!trade list`.
  `!trade help`. Pending offers expire after `TRADE_OFFER_TTL_MS` (default 300000 = 5 min).
- **Atomic + safe**: on accept, ownership of BOTH sides is **re-validated** and the swap executed in
  ONE inventory transaction (`inventory.swapCards()`; validate-all-then-apply; atomic temp-file+rename
  write). If anything changed (not owned / insufficient), the offer is voided and NOTHING moves.
  Self-trades rejected; can't trade unknown users. Card **counts and total apple-slice value are
  conserved**; `packsOpened` untouched; `uniqueCards` may shift. Recipient `acquiredAt` = trade time
  (merged with any earlier acquisition); sender's `acquiredAt` for remaining copies unchanged.
- **Idempotent**: Twitch EventSub at-least-once redelivery is deduped by `message_id`; accepting
  consumes the offer so a redelivered accept can't double-swap.
- **Audit**: pending offers + `completed` history + processed-message ids in `data/trades.json`
  (gitignored). Emits `{ type: "trade-offer", ... }` + `{ type: "trade", ... }` (+`{type:"trade-error"}`)
  over SSE `/events`, posts a chat announcement, and **refreshes the leaderboard** (trades move value).
- **Offline**: `npm run simulate-trade` (scratch dir, two seeded viewers, full offer->accept);
  `npm run trade -- <actor-id|@login> "<!trade command>"` (no Twitch; `DATA_DIR`); `src/trade.js`
  `processTradeCommand()`, `parseTradeCommand()`, `inventory.swapCards()`.
- Core code: `src/trade.js`; `src/inventory.js` `swapCards()` / `TradeError`; `src/cards/variants.js`
  `normalizeCardKey()`. (See "Security / honesty notes" re non-monetary + Twitch ToS.)

### Secret rarity + sound cue

- **`rarity: "secret"`**, rarity **above legendary**. `DEFAULT_RARITY_WEIGHTS.secret=0.2858617473718539` vs `legendary=0.5`; no guarantee; still needs a `secret` card in `data/cards.json`. `PREMIUM_RARITIES` includes `secret`; `GUARANTEE_PREMIUM` can upgrade to it. 
- **Value:** `DEFAULT_APPLE_SLICES_BY_RARITY.secret=168`; more than `legendary=74`; variant multipliers still stack (`appleSlices` base overrides). `.card.secret`.
- **Border:** distinct **colorful gradient border** `.card.secret { border-image: linear-gradient(...); }`, `padding-box`/`border-box`, shadow. Stacks with foil/ghost/misprint CSS.
- **Sound cue:** user-provided **`overlay/sounds/lore.mp3`**. `LORE_SOUND_SRC='/sounds/lore.mp3'`; `renderPack` plays **once per render** if any `rarity==="secret"`, including **`npm run preview-card -- --id ... --rarity secret`**. **Same cue real pack + individual preview.** Show Off top-five suppresses sound. 
- **Supported:** browser/OBS-dependent `.mp3`, `.wav`, `.ogg`, `.oga`, `.webm`, `.m4a`, `.aac`, `.flac`. **`mp3`/`wav` safest.** Server MIME added. To use another filename/extension, place in `overlay/sounds/` and edit `LORE_SOUND_SRC`. Not bundling audio; provide file. Browser autoplay/OBS audio permissions may block `Audio.play()`; `.catch` logs. 
- `npm run preview-card -- --id c001 --rarity secret`. 

### "Top Collection" leaderboard browser source

A second browser source at **`http://localhost:3000/leaderboard`** (`overlay/leaderboard.html`, transparent background) shows the **top collector**:

- **name** — Twitch display name (`userName`, falls back to `userLogin`);
- **number of packs opened** (`packsOpened`);
- **number of unique cards** (`uniqueCards`, variants counted separately, e.g. `c001` vs `c001:foil`);
- **number of apple slices the collection is worth** (`totalAppleSlices` = `sum(count * appleSlices)` incl. foil/ghost/misprint; aliases `appleSlices`, `collectionValueAppleSlices`).

**Top collector** = highest total apple slices; **any primary-score tie breaks by recency, with the most recently opened pack / pull favored** (`lastPackAt`, falling back to recently pulled per-card timestamps on legacy inventory), then unique cards, then packs opened, then name. `lastPackAt` is set when a pack is granted; trades don't count as pulls. Set `LEADERBOARD_RANK_BY` to `totalAppleSlices` (default) | `uniqueCards` | `packsOpened`. `LEADERBOARD_TITLE` (default `Top Collection`), `LEADERBOARD_LIMIT` (0 = all users in `users`; leaderboard-wide per-card sections are not truncated).

**Most valuable single card in chat (`mostValuableCard`)** — a **separate leaderboard section** (`overlay/leaderboard.html` `#topCard`, rendered by `renderTopCard`). Across **all** viewers' `owned`, find the **single highest per-copy value** card; **per-copy `appleSlices`, NOT count-weighted**; value re-derived via `appleSlicesForCard` (rarity + `baseAppleSlices` + all variant multipliers incl. foil/ghost/misprint/glitch + `secret`); independently scanned (**not necessarily the same person as `leader`**). Skips `count<1`. `null` when nobody owns any card. Card `type` is not shown. **Deterministic tie-breaks:** value desc -> **most recent pull** (`lastPulledAt`, then `lastAcquiredAt`, then `acquiredAt`) -> `cardKey` -> holder `userId`. Shape: `{ ...card, appleSlices, key, holder: { userId, name, userName, userLogin } }`. Pushed in the same `type:"leaderboard"` event + `/leaderboard.json` + `/api/leaderboard`; refreshes on every pack + trade; `LEADERBOARD_LIMIT` does not truncate it.

**Card of the week (`cardOfTheWeek`)** — a **separate leaderboard section** (`#cardOfTheWeek`). Find the **single highest per-copy value card pulled in the rolling seven-day window** ending at `generatedAt`; includes printing/pulls made in the past seven days, **not just currently recently acquired**; scans **all viewers**; **not count-weighted**; uses `appleSlicesForCard`; skips `count<1`; `null` when no card was pulled in seven days. A key counts when `lastPulledAt` is within seven days (inclusive); legacy inventory falls back to `lastAcquiredAt`, then `acquiredAt`. **Ties:** value desc -> most recent pull -> `cardKey` -> holder `userId`. Future timestamps are excluded. **Recomputed and pushed when a pack is opened**, not checked on an independent timer; other leaderboard refreshes evaluate it at request/render time. `lastPulledAt` tracks pack pulls per key; it is not reset by trading.

**Updates with each pack opened + each trade** (`src/server.js`): after every `type:"pack"` or `type:"trade"` broadcast the server recomputes and pushes `{ type:"leaderboard", ... }` over `/events` **whether the top collector was dethroned or not**. Card-of-the-week's live refresh is triggered per pack; it has no periodic checking. (Trades conserve value but can re-rank.) The page re-renders on every update; it also re-fetches on load/reconnect. Fields: `leader`, `users`, `userCount`, `rankBy`, `title`, `generatedAt`, `lastPack`, `previousLeader`, `leaderChanged`, `dethroned`, `dethronedUser`, `mostValuableCard`, `cardOfTheWeek`. Independent of the pack-opening overlay; safe to run both sources at once. `preview-card` never mutates inventory (reads only). `npm run simulate` goes through the real `processRedemption`, so it **does** open a pack, increment `packsOpened`, write `data/inventory.json`, and print the emitted `pack` (it runs no server itself; `npm start`'s server broadcasts `leaderboard` for real redemptions) — run it against a scratch `DATA_DIR` to avoid touching real data.

**Packs opened** (`packsOpened`): one per processed pack redemption, per viewer. New inventories track it exactly; existing records without it derive `round(cardsOpened / PACK_SIZE)`. Exposed on `pack` events, `getCollectionSummary`, and the leaderboard.

**JSON APIs:** `GET /leaderboard.json` and `GET /api/leaderboard` return `{ title, rankBy, generatedAt, userCount, leader, users, mostValuableCard, cardOfTheWeek }`. `src/leaderboard.js` `getLeaderboard()`; `src/inventory.js` `getAllInventories()`.

```powershell
npm start
# OBS browser source -> http://localhost:3000/leaderboard
```

## How it works

1. **Reward** — `ensureReward()` creates a custom reward `REWARD_TITLE` costing
   `REWARD_COST`, default `500`, `is_user_input_required=false`, `should_redemptions_skip_request_queue=false`.
2. **EventSub (WebSocket)** — connect `wss://eventsub.wss.twitch.tv/ws`, on
   `session_welcome` create subscription `channel.channel_points_custom_reward_redemption.add`
   v1 with `condition.broadcaster_user_id` + `reward_id`. No public HTTPS endpoint needed.
   `session_reconnect` is followed; `revocation` is logged.
3. **Redemption** — `processRedemption()` is **idempotent** on redemption `id`
   (`data/processed.json`). On match: `buildPack()` → `grantCards()` → emit overlay event →
   optional chat message → `PATCH .../redemptions` `FULFILLED`. On error → `CANCELED`
   (refund) + error event. Twitch can retry; duplicates are ignored.
4. **Overlay** - local HTTP + SSE server (`/overlay`, `/events`, `/health`).

### Compact inventory (`data/inventory.json`)

`src/inventory.js` stores **one `owned` entry per unique `cardKey`, not one entry per opened copy**. Only source-of-truth facts are persisted; **everything derived is recomputed on read** (`recompute()`), and the file is written as **readable 2-space pretty-printed JSON** atomically (temp-file + rename). Slimming comes from removing redundant/derived fields, not from collapsing whitespace.

- `cardKey = id` for normal; `id:foil`, `id:ghost`, `id:foil+ghost` for variants. **Duplicate means same `id` AND same full sorted variant set.** Foil normal aren't duplicates; foil vs foil+ghost aren't duplicates. `key`, `baseCardId`, `variant`, and the `foil`/`ghost`/`misprint`/`glitch` booleans are re-derived; variants are stored once in `variants[]` (omitted when empty).
- `count` = number of copies opened. `cardsOpened` = total copies. `uniqueCards` = number of `owned` entries.
- `packsOpened` = number of packs opened (one per processed pack redemption); existing records derive `round(cardsOpened / PACK_SIZE)`. `userName` = Twitch display name (falls back to `userLogin`).
- `acquiredAt` = **first time that exact card instance was acquired**; it is not overwritten on re-acquire. `lastAcquiredAt` = most recent re-acquire. `lastAcquiredAt` is **omitted when identical to `acquiredAt`** (restored on read). `lastPulledAt` = most recent **pack pull** for this key; re-pulling updates it, trading does not.
- `appleSlices` = value per copy; `totalAppleSlices` = `count * appleSlices`. `appleSlices` = `baseAppleSlices` × variant multipliers (`foil=2`, `ghost=8`, `misprint=200`, `glitch=100`, stacking), so only **`baseAppleSlices`** (pre-variant value) is persisted, not final `appleSlices`. `mostValuableCard` points to highest per-copy `appleSlices`, tie -> most recently pulled (`lastPulledAt` / `lastAcquiredAt` / `acquiredAt`).
- **Not persisted** (recomputed on read): user-level `cardsOpened`, `totalAppleSlices`, `uniqueCards`, `mostValuableCard`, `uniqueBaseCards`, `cardCounts`, `cardsById`; per-card `key`, `variant`, variant booleans, `appleSlices`, `totalAppleSlices`, `quantity`, legacy `firstAcquiredAt`/`firstOpenedAt`/`lastOpenedAt` aliases; `baseCardId` (re-derived from `id`, persisted only when it differs). `cardsById` / `cardCounts` are derived in `getInventory` / `getCollectionSummary`. `owned` keeps a slim card snapshot + count (unknown extra fields are preserved).
- **Old bulky inventory migrates:** reading old every-copy `owned`, `firstOpenedAt`, `firstAcquiredAt`, `lastOpenedAt`, persisted derived stats, etc. recomputes counts; next `grantCards` / `swapCards` writes slim form. **`compactInventory()`** (or `npm run compact-inventory`, `src/compact-inventory.js`) rewrites every user to slim form in one pass; it is **lossless + self-checking** (re-parses the slim output and re-recomputes; refuses to write on any mismatch).

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run auth` | device-code OAuth; saves broadcaster token |
| `npm run setup-reward` | create/reuse custom reward |
| `npm start` | run EventSub listener + overlay |
| `npm run simulate` | offline dry-run of one fake redemption |
| `npm run simulate-trade` | offline scratch-dir trade offer->accept simulation |
| `npm run trade` | offline `!trade` command against `DATA_DIR` (no Twitch) |

## Files

```
src/config.js            env + defaults
src/env.js               tiny .env loader
src/twitch/auth.js       token store + refresh
src/twitch/helix.js      Helix API wrapper
src/twitch/eventsub.js   EventSub WebSocket client
src/twitch/rewards.js    ensureReward()
src/cards/{pool,pack,rng,value}.js card pool, pack builder, secure RNG, apple-slice values
src/inventory.js         per-viewer JSON inventory
src/redemption.js        core handler (idempotent, fulfill/refund)
src/server.js            overlay HTTP + SSE + /leaderboard routes
src/leaderboard.js       "Top Collection" leaderboard (getLeaderboard)
src/index.js             main
src/auth-cli.js          device-code OAuth CLI
src/setup-reward.js      reward creation CLI
src/simulate.js          offline test
src/simulate-trade.js    offline trade simulation (scratch DATA_DIR)
src/trade.js             peer-to-peer trading (parse + offers + atomic swap + chat)
src/trade-cli.js         offline `!trade` command CLI
overlay/                 OBS browser-source overlay
overlay/leaderboard.*    "Top Collection" leaderboard browser source (/leaderboard)
data/cards.json          card pool
```

## Security / honesty notes

- Never paste tokens in chat. `.env` and `data/tokens.json` are gitignored. Token is not printed.
- Only request scopes you use. Only the broadcaster can authorize channel-points scopes.
- Helix has rate limits; EventSub retries notifications — keep handling idempotent.
- Keep digital cards **non-monetary**. Trading (see "Card trading") moves cards only - 
  it never creates value or involves money; total apple slices are conserved per swap. Check Twitch
  Terms/Community Guidelines on gambling and channel-point games, especially if cards can be traded/sold for value.
  Not legal advice.
- Trades require mutual consent + at-least-once-safe idempotency; nothing moves until a validated `accept`;
  `data/trades.json` keeps a pending + completed audit log. `user:read:chat` reads chat for commands only.

## Not yet verified

Scaffolding only. Node/npm were not available in the authoring environment, so
`npm install`, `npm run simulate`, and real Twitch calls have **not** been executed.
Run `npm run simulate` first on a Node 20+ machine, then test against a real
Affiliate/Partner channel.


