import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { getLeaderboard } from './leaderboard.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  // audio cues (browser/OBS codec support varies; mp3/wav are safest)
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

// Local HTTP server for an OBS browser-source overlay + Server-Sent Events stream.
//   GET /overlay        -> overlay page
//   GET /leaderboard    -> "Top Collection" leaderboard page (OBS browser source)
//   GET /leaderboard.json -> leaderboard JSON
//   GET /api/leaderboard  -> leaderboard JSON (alias)
//   GET /events         -> SSE stream of pack-opened + leaderboard events
//   GET /health         -> { ok: true }
export function createOverlayServer({ port = 3000, overlayDir }) {
  const clients = new Set();
  let lastBroadcast = null;
  let lastLeaderboard = null;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // "Top Collection" leaderboard JSON (recomputed from inventory on every request)
    if (pathname === '/leaderboard.json' || pathname === '/api/leaderboard') {
      try {
        const body = getLeaderboard();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify(body));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('retry: 3000\n\n');
      clients.add(res);
      if (lastBroadcast) res.write(`data: ${JSON.stringify(lastBroadcast)}\n\n`); // replay latest
      req.on('close', () => clients.delete(res));
      return;
    }

    // static overlay files
    let filePath = pathname === '/overlay' || pathname === '/' ? '/index.html' : pathname;
    if (pathname === '/leaderboard' || pathname === '/leaderboard/') filePath = '/leaderboard.html';
    const safe = normalize(filePath).replace(/^([/\\])+/, '');
    const full = join(overlayDir, safe);
    if (!full.startsWith(normalize(overlayDir))) {
      res.writeHead(403).end();
      return;
    }
    try {
      const data = await readFile(full);
      res.writeHead(200, { 'Content-Type': MIME[extname(full)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('not found');
    }
  });

  const send = (obj) => {
    const data = `data: ${JSON.stringify(obj)}\n\n`;
    for (const c of clients) c.write(data);
  };

  // Recompute + push the "Top Collection" leaderboard. Fires on EVERY pack opened,
  // whether or not the top collector changed (dethroned) or not.
  const broadcastLeaderboard = (trigger) => {
    let next;
    try {
      next = getLeaderboard();
    } catch {
      return; // never break pack broadcasting because leaderboard recompute failed
    }
    const previousLeader = lastLeaderboard?.leader ?? null;
    const previousLeaderId = previousLeader?.userId ?? null;
    const leaderId = next.leader?.userId ?? null;
    const leaderChanged = previousLeaderId !== leaderId;
    lastLeaderboard = next;
    send({
      type: 'leaderboard',
      ...next,
      // What just happened; leaderboard still refreshes regardless of dethroned or not.
      lastPack: trigger
        ? {
            user: trigger.user ?? null,
            redemptionId: trigger.redemptionId ?? null,
            packAppleSlices: trigger.packAppleSlices ?? 0,
            cardsOpened: trigger.cardsOpened ?? trigger.totalOwned ?? 0,
            packsOpened: trigger.packsOpened ?? 0,
          }
        : null,
      previousLeader,
      leaderChanged,
      dethroned: leaderChanged && previousLeader != null, // a previous top collector lost #1
      dethronedUser: leaderChanged && previousLeader != null ? previousLeader : null,
    });
  };

  return {
    server,
    listen: () => new Promise((resolve) => server.listen(port, resolve)),
    broadcast: (obj) => {
      lastBroadcast = obj;
      send(obj);
      // update leaderboard with each pack opened + each trade (trades move value between users)
      if (obj?.type === 'pack' || obj?.type === 'trade') broadcastLeaderboard(obj);
    },
    broadcastLeaderboard,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
