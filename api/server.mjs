import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createTransport } from './transport.mjs';

const reactions = ['👏', '🎉', '💡', '❤️'];
const previewFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/wall.css', ['wall.css', 'text/css']],
  ['/wall.js', ['wall.js', 'text/javascript']],
]);

function json(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}

function rateLimit(capacity, now = Date.now) {
  let tokens = capacity;
  let updatedAt = now();
  return () => {
    const time = now();
    tokens = Math.min(capacity, tokens + Math.max(0, time - updatedAt) * capacity / 60_000);
    updatedAt = time;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2048) return { tooLarge: true };
    chunks.push(chunk);
  }
  try {
    return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
}

function normalize(data) {
  if (!data || typeof data.name !== 'string' || typeof data.text !== 'string') return;
  const name = data.name.trim();
  const text = data.text.trim();
  if (!name || name.length > 24 || text.length > 240) return;
  if (data.reaction != null && !reactions.includes(data.reaction)) return;
  if (!text && !data.reaction) return;
  return { id: randomUUID(), at: new Date().toISOString(), name, text, reaction: data.reaction ?? null };
}

export function createWall({ transport = createTransport(), local = false, now = Date.now } = {}) {
  const allowPost = rateLimit(30, now);
  const allowConnect = rateLimit(120, now);
  return createServer({ requestTimeout: 15_000 }, (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    handle(req, res).catch((error) => {
      // SDK errors can include the negotiate URL or request headers.
      console.error('Event wall request failed', { code: error.code, status: error.statusCode, name: error.name });
      if (res.headersSent) res.destroy();
      else json(res, 503, { error: 'The live wall is temporarily unavailable.' });
    });
  });

  async function handle(req, res) {
    const path = new URL(req.url, 'http://wall.local').pathname;
    if (req.method === 'GET') {
      if (path === '/api/health') return json(res, 200, { status: 'ok' });
      if (path === '/api/config') return json(res, 200, { mode: transport.mode, ready: transport.ready });
      if (path === '/api/events' && transport.subscribe) {
        if (!allowConnect()) return json(res, 429, { error: 'Try connecting again shortly.' }, { 'Retry-After': '1' });
        if (transport.subscribe(res)) return;
        return json(res, 503, { error: 'The demo wall is full.' });
      }
      if (path === '/api/negotiate' && transport.negotiate) {
        if (!transport.ready) return json(res, 503, { error: 'Configure Azure Web PubSub first.' });
        if (!allowConnect()) return json(res, 429, { error: 'Try connecting again shortly.' }, { 'Retry-After': '1' });
        return json(res, 200, { url: await transport.negotiate() });
      }
      if (local && previewFiles.has(path)) {
        const [file, type] = previewFiles.get(path);
        const body = await readFile(new URL(`../frontend/${file}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(body);
      }
    }

    if (req.method === 'POST' && path === '/api/messages') {
      if (!transport.ready) return json(res, 503, { error: 'The wall is not configured.' });
      if (req.headers['sec-fetch-site'] === 'cross-site' || req.headers['sec-fetch-site'] === 'same-site') {
        return json(res, 403, { error: 'Post from the wall itself.' });
      }
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return json(res, 415, { error: 'Send a JSON message.' });
      }
      if (!allowPost()) return json(res, 429, { error: 'Too many posts. Try again shortly.' }, { 'Retry-After': '2' });
      const { data, tooLarge } = await readJson(req);
      if (tooLarge) return json(res, 413, { error: 'The message is too large.' }, { Connection: 'close' });
      const message = normalize(data);
      if (!message) return json(res, 400, { error: 'Enter a name and a valid message or reaction.' });
      await transport.publish(message);
      return json(res, 201, message);
    }
    json(res, 404, { error: 'Not found.' });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.env.LOCAL_PREVIEW === '1';
  const port = Number(process.env.PORT ?? (local ? 3000 : 8080));
  createWall({ local }).listen(port, local ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`Event wall listening on port ${port}`);
  });
}
