import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createWall } from './server.mjs';

async function listen(t, options) {
  const server = createWall(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function post(base, body, headers = {}) {
  return fetch(`${base}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
}

test('rejects invalid and cross-site posts without broadcasting', async (t) => {
  const base = await listen(t, { transport: { ready: true, publish: () => assert.fail('Unexpected broadcast') } });
  for (const body of [
    { name: '', text: 'Hi' },
    { name: 'Alex', text: '' },
    { name: 'Alex', text: 'a'.repeat(241) },
    { name: 'Alex', text: '', reaction: '☕' },
  ]) assert.equal((await post(base, body)).status, 400);
  assert.equal((await post(base, { name: 'Alex', text: 'a'.repeat(3000) })).status, 413);
  assert.equal((await post(base, { name: 'Alex', text: 'Hello' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
});

test('broadcasts valid reactions and throttles a burst with recovery', async (t) => {
  const messages = [];
  let time = 0;
  const base = await listen(t, {
    now: () => time,
    transport: { ready: true, publish: (message) => messages.push(message) },
  });
  const body = { name: ' Alex ', text: '', reaction: '👏' };
  for (let i = 0; i < 30; i++) assert.equal((await post(base, body)).status, 201);
  assert.equal((await post(base, body)).status, 429);
  assert.equal(messages.length, 30);
  assert.equal(messages[0].name, 'Alex');
  assert.equal(messages[0].reaction, '👏');
  time += 2000;
  assert.equal((await post(base, body)).status, 201);
});
