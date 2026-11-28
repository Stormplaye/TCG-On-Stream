import { scopes, paths } from './config.js';
import { saveTokens } from './twitch/auth.js';

// OAuth 2.0 Device Code flow (no redirect server; this step needs no client secret).
// Run `npm run auth`, open the printed URL, enter the code, approve scopes.
const DEVICE_URL = 'https://id.twitch.tv/oauth2/device';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const clientId = process.env.TWITCH_CLIENT_ID;
  if (!clientId) throw new Error('Missing TWITCH_CLIENT_ID. Copy .env.example to .env and fill it in.');
  const scope = scopes.join(' ');

  const deviceRes = await fetch(DEVICE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, scopes: scope }),
  });
  if (!deviceRes.ok) throw new Error(`device request failed ${deviceRes.status}: ${await deviceRes.text()}`);
  const device = await deviceRes.json();

  console.log('\n=== Authorize this app ===');
  console.log('Open:', device.verification_uri);
  console.log('Code:', device.user_code);
  console.log('Scopes:', scope, '\n');

  let intervalMs = (device.interval ?? 5) * 1000;
  const deadline = Date.now() + (device.expires_in ?? 1800) * 1000;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const tokenRes = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        scopes: scope,
        device_code: device.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });
    const json = await tokenRes.json().catch(() => ({}));
    if (tokenRes.ok) {
      // Identify the broadcaster
      const selfRes = await fetch('https://api.twitch.tv/helix/users', {
        headers: { 'Client-Id': clientId, Authorization: `Bearer ${json.access_token}` },
      });
      const self = (await selfRes.json().catch(() => ({})))?.data?.[0] ?? {};
      const tokens = {
        ...json,
        expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
        broadcaster_id: self.id ?? null,
        broadcaster_login: self.login ?? null,
      };
      saveTokens(tokens);
      console.log(`\nSaved token to ${paths.tokensFile}`);
      console.log(`Broadcaster: ${tokens.broadcaster_login ?? '?'} (${tokens.broadcaster_id ?? '?'})`);
      console.log('Token value is NOT printed. Keep data/ out of version control.\n');
      return;
    }
    // Twitch sends {"status":400,"message":"authorization_pending"} (sometimes {"error":...}).
    const pending = json.error === 'authorization_pending' || json.message === 'authorization_pending';
    const slowDown = json.error === 'slow_down' || json.message === 'slow_down';
    if (pending) continue; // keep polling until user approves
    if (slowDown) { intervalMs += 5000; continue; } // poll slower
    throw new Error(`token error: ${JSON.stringify(json)}`);
  }
  throw new Error('Device code expired before authorization. Re-run `npm run auth`.');
}

main().catch((err) => {
  console.error('auth failed:', err.message);
  process.exit(1);
});
