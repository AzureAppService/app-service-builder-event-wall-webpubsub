const form = document.querySelector('#compose');
const nameInput = document.querySelector('#name');
const text = document.querySelector('#text');
const count = document.querySelector('#count');
const post = document.querySelector('#post');
const status = document.querySelector('#status');
const error = document.querySelector('#error');
const empty = document.querySelector('#empty');
const messages = document.querySelector('#messages');
const reactions = [...form.querySelectorAll('[data-reaction]')];
const visibleIds = new Set();
let reaction = null;
let online = false;
let sending = false;
let mode;

function setStatus(label, connected = false) {
  online = connected;
  post.disabled = !online || sending;
  status.dataset.online = String(online);
  status.textContent = label;
}

function selectReaction(value) {
  reaction = value;
  for (const button of reactions) button.setAttribute('aria-pressed', String(button.dataset.reaction === reaction));
}

function showMessage(message) {
  if (!message || typeof message.id !== 'string' || typeof message.name !== 'string' ||
      typeof message.text !== 'string' || !Number.isFinite(Date.parse(message.at)) ||
      visibleIds.has(message.id)) return;
  const row = document.createElement('li');
  row.dataset.id = message.id;
  const byline = document.createElement('div');
  byline.className = 'byline';
  const name = document.createElement('strong');
  name.textContent = message.name;
  const time = document.createElement('time');
  time.dateTime = message.at;
  time.textContent = new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  byline.append(name, time);
  const body = document.createElement('p');
  body.textContent = [message.reaction, message.text].filter(Boolean).join(' ');
  row.append(byline, body);
  messages.prepend(row);
  visibleIds.add(message.id);
  empty.hidden = true;
  if (messages.children.length > 40) {
    visibleIds.delete(messages.lastElementChild.dataset.id);
    messages.lastElementChild.remove();
  }
}

text.addEventListener('input', () => { count.textContent = `${text.value.length} / 240`; });
for (const button of reactions) {
  button.addEventListener('click', () => selectReaction(reaction === button.dataset.reaction ? null : button.dataset.reaction));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!online || sending) return;
  error.textContent = '';
  if (!nameInput.value.trim() || (!text.value.trim() && !reaction)) {
    error.textContent = 'Enter a name and a message or reaction.';
    return;
  }
  sending = true;
  post.disabled = true;
  try {
    const response = await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nameInput.value, text: text.value, reaction }),
      signal: AbortSignal.timeout(12_000),
    });
    const result = await response.json();
    if (!response.ok) {
      error.textContent = result.error || 'Could not post. Try again.';
      return;
    }
    showMessage(result);
    text.value = '';
    count.textContent = '0 / 240';
    selectReaction(null);
  } catch {
    error.textContent = 'Could not confirm the post. Check the feed before trying again.';
  } finally {
    sending = false;
    post.disabled = !online;
  }
});

function receive(event) {
  try {
    showMessage(JSON.parse(event.data));
  } catch {
    console.warn('Ignored a malformed event.');
  }
}

function connectSse() {
  const stream = new EventSource('/api/events');
  stream.addEventListener('ready', () => setStatus('Live · Standalone', true));
  stream.addEventListener('post', receive);
  stream.addEventListener('error', () => {
    setStatus('Reconnecting to the wall…');
    if (stream.readyState === EventSource.CLOSED) setTimeout(connectSse, 5000);
  });
}

async function connectPubSub() {
  try {
    const response = await fetch('/api/negotiate', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Negotiation failed');
    const { url } = await response.json();
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => setStatus('Live · Azure Web PubSub', true));
    socket.addEventListener('message', receive);
    socket.addEventListener('close', () => {
      setStatus('Reconnecting to Azure Web PubSub…');
      setTimeout(connectPubSub, 5000);
    });
  } catch {
    setStatus('Cannot connect to Azure Web PubSub yet. Retrying…');
    setTimeout(connectPubSub, 5000);
  }
}

async function start() {
  try {
    const response = await fetch('/api/config', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Configuration unavailable');
    const config = await response.json();
    mode = config.mode;
    if (!config.ready) setStatus('Azure Web PubSub isn’t configured. See the README.');
    else if (mode === 'sse') connectSse();
    else if (mode === 'webpubsub') await connectPubSub();
    else setStatus('Unknown wall transport.');
  } catch {
    setStatus('The wall is unavailable. Retrying…');
    setTimeout(start, 5000);
  }
}

start();
