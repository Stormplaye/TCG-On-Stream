// Offline chat-command trade CLI. No Twitch needed; operates on DATA_DIR inventory.
//
//   npm run trade -- <actor> "<command>"
//   npm run trade -- alice "!trade @bob c001 for c002"
//   npm run trade -- @bob "!trade accept @alice"
//
//   <actor>  Twitch user id OR @login/name of an existing viewer in data/inventory.json
//   command  full trade command string (quote it). No chat messages are sent.
import { getAllInventories } from './inventory.js';
import { processTradeCommand, findUserByName } from './trade.js';

const [actorArg, ...rest] = process.argv.slice(2);
const command = rest.join(' ').trim();

if (!actorArg || !command) {
  console.error('usage: npm run trade -- <actor-id|@login> "<!trade command>"');
  console.error('example: npm run trade -- alice "!trade @bob c001 for c002"');
  process.exit(1);
}

const users = getAllInventories();
const asName = findUserByName(users, actorArg);
const rec = asName ?? users.find((u) => String(u.userId) === actorArg.replace(/^@/, ''));
if (!rec) {
  console.error(`actor "${actorArg}" not found in inventory (need an existing viewer id or login).`);
  process.exit(1);
}

const events = [];
const result = await processTradeCommand(
  { id: String(rec.userId), login: rec.userLogin ?? null, name: rec.userName ?? rec.userLogin ?? null },
  command,
  { dryRun: true, enableChat: false, emit: (e) => events.push(e) }
);

if (result === null) {
  console.error(`not a trade command: "${command}"`);
  process.exit(1);
}

console.log(JSON.stringify({ result, events }, null, 2));
process.exit(result.ok ? 0 : 1);
