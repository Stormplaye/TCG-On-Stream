import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';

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
//   GET /events         -> SSE stream of pack-opened events
//   GET /health         -> { ok: true }
export function createOverlayServer({ port = 3000, overlayDir }) {
  const clients = new Set();
  let lastBroadcast = null;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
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

  return {
    server,
    listen: () => new Promise((resolve) => server.listen(port, resolve)),
    broadcast: (obj) => {
      lastBroadcast = obj;
      const data = `data: ${JSON.stringify(obj)}\n\n`;
      for (const c of clients) c.write(data);
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
