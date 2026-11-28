import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths } from './config.js';

function load() {
  if (!existsSync(paths.inventoryFile)) return { users: {} };
  try {
    return JSON.parse(readFileSync(paths.inventoryFile, 'utf8'));
  } catch {
    return { users: {} };
  }
}

function save(data) {
  mkdirSync(dirname(paths.inventoryFile), { recursive: true });
  writeFileSync(paths.inventoryFile, JSON.stringify(data, null, 2));
}

// Grant cards to a viewer, keyed by Twitch user id. Returns updated user record.
export function grantCards(userId, userLogin, cards) {
  const data = load();
  const user = data.users[userId] ?? { userId, userLogin, owned: [] };
  user.userLogin = userLogin ?? user.userLogin;
  const acquiredAt = new Date().toISOString();
  user.owned.push(...cards.map((c) => ({ ...c, acquiredAt })));
  data.users[userId] = user;
  save(data);
  return user;
}

export function getInventory(userId) {
  return load().users[userId] ?? null;
}
