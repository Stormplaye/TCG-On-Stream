import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { twitchConfig, paths } from '../config.js';

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';

export function loadTokens() {
  if (!existsSync(paths.tokensFile)) return null;
  try {
    return JSON.parse(readFileSync(paths.tokensFile, 'utf8'));
  } catch {
    return null;
  }
}

export function saveTokens(tokens) {
  mkdirSync(dirname(paths.tokensFile), { recursive: true });
  writeFileSync(paths.tokensFile, JSON.stringify(tokens, null, 2));
}

export async function getValidAccessToken() {
  const tokens = loadTokens();
  if (!tokens?.access_token) {
    throw new Error('No Twitch token. Run `npm run auth` first.');
  }
  if (tokens.expires_at && Date.now() < tokens.expires_at - 60_000) {
    return tokens.access_token;
  }
  return refreshTokens(tokens);
}

export async function refreshTokens(tokens) {
  const { clientId, clientSecret } = twitchConfig();
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
    client_id: clientId,
    client_secret: clientSecret,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) {
    throw new Error(`Token refresh failed ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  const merged = {
    ...tokens,
    ...json,
    expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  saveTokens(merged);
  return merged.access_token;
}
