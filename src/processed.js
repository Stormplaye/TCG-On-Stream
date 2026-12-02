import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { paths } from './config.js';

// Idempotency store for processed redemption ids (data/processed.json).
export function loadProcessed() {
  if (!existsSync(paths.processedFile)) return new Set();
  try {
    return new Set(JSON.parse(readFileSync(paths.processedFile, 'utf8')));
  } catch {
    return new Set();
  }
}

export function markProcessed(set, id) {
  set.add(id);
  mkdirSync(dirname(paths.processedFile), { recursive: true });
  writeFileSync(paths.processedFile, JSON.stringify([...set], null, 2));
}
