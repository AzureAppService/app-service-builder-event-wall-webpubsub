import { randomUUID } from 'node:crypto';
import { DefaultAzureCredential } from '@azure/identity';
import { WebPubSubServiceClient } from '@azure/web-pubsub';

export function createTransport(env = process.env) {
  const endpoint = env.WEB_PUBSUB_ENDPOINT;
  const hub = env.WEB_PUBSUB_HUB;
  const ready = Boolean(endpoint && hub);
  let client;
  if (ready) {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.webpubsub.azure.com') ||
        url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/' ||
        !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(hub)) {
      throw new Error('Use an Azure Web PubSub HTTPS endpoint and a valid hub name.');
    }
    client = new WebPubSubServiceClient(url.origin, new DefaultAzureCredential(), hub, {
      retryOptions: { maxRetries: 0 },
    });
  }
  return {
    mode: 'webpubsub',
    ready,
    async negotiate() {
      const { url } = await client.getClientAccessToken({
        expirationTimeInMinutes: 5,
        userId: randomUUID(),
      });
      return url;
    },
    async publish(message) {
      await client.sendToAll(message);
    },
  };
}
