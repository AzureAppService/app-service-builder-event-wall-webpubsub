import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createWall } from './server.mjs';
import { createTransport } from './transport.mjs';

test('starts without settings but does not offer tokens', async (t) => {
  const base = await listen(t, createTransport({}));
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { mode: 'webpubsub', ready: false });
  assert.equal((await fetch(`${base}/api/negotiate`)).status, 503);
});

test('negotiate returns a no-store URL without exposing any other SDK data', async (t) => {
  const url = 'wss://example.webpubsub.azure.com/client/hubs/eventwall?access_token=example';
  const base = await listen(t, { mode: 'webpubsub', ready: true, negotiate: async () => url });
  const response = await fetch(`${base}/api/negotiate`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { url });
});

async function listen(t, transport) {
  const server = createWall({ transport }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}
