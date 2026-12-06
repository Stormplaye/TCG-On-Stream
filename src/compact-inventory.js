#!/usr/bin/env node
// One-shot maintenance: rewrite data/inventory.json in slim, lossless form.
// Safe: verifies the slim rewrite reproduces identical recomputed inventory before writing.
// Output is readable 2-space pretty-printed JSON; slimming removes redundant fields, not whitespace.
import { compactInventory } from './inventory.js';

const res = compactInventory();
console.log(`compacted ${res.users} user(s): ${res.inventoryFile}`);
console.log(`${res.before} -> ${res.after} bytes; lossless verified; readable pretty-printed JSON.`);
