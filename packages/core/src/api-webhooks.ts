// Outbound webhooks (G2): the organization's endpoints, their delivery log, and the receiver's verify helper. The server keeps
// the rules (events, signing, retries, who may); these only call it, as the CLI does.
//   GET    /api/webhooks                         the events and the endpoints (never their secrets)
//   POST   /api/webhooks                         add an endpoint { url, events?, description?, enabled? } → its secret, once
//   PATCH  /api/webhooks/:id                     change url, events, description or enabled
//   DELETE /api/webhooks/:id                     remove it
//   POST   /api/webhooks/:id/rotate              a new secret, once { now? } (the old one signs too for 24 h unless now)
//   POST   /api/webhooks/:id/test                send a `ping`
//   GET    /api/webhooks/deliveries              the delivery log (?endpoint=&state=&event=&limit=)
//   GET    /api/webhooks/deliveries/:id          one delivery and its attempts
//   POST   /api/webhooks/deliveries/:id/redeliver the same event again
import type { Client } from './client.js';
import * as R from './http/routes.js';
import type { WebhookDeliveryInfo, WebhookEndpointInfo, WebhookEndpointInput, WebhookSecretAnswer, WebhooksView } from './http/types.js';

// The shapes are the shared layer's (http/types.ts), read by the console too; the same names stay exported here.
export type { WebhookAttemptInfo, WebhookDeliveryInfo, WebhookEndpointInfo, WebhookEndpointInput, WebhookSecretAnswer, WebhooksView } from './http/types.js';

export const webhooks = (c: Client) => R.webhooks<WebhooksView>(c);
export const addWebhook = (c: Client, e: WebhookEndpointInput & { url: string }) => R.addWebhook<WebhookSecretAnswer>(c, e);
export const updateWebhook = (c: Client, id: string, e: WebhookEndpointInput) => R.updateWebhook<{ endpoint: WebhookEndpointInfo }>(c, id, e);
export const removeWebhook = (c: Client, id: string) => R.removeWebhook<{ ok: true; removed: string }>(c, id);
export const rotateWebhookSecret = (c: Client, id: string, o: { now?: boolean } = {}) => R.rotateWebhookSecret<WebhookSecretAnswer>(c, id, o);
export const testWebhook = (c: Client, id: string) => R.testWebhook<{ delivery: WebhookDeliveryInfo }>(c, id);
export const webhookDeliveries = (c: Client, q: { endpoint?: string; state?: string; event?: string; limit?: number } = {}) => R.webhookDeliveries<{ deliveries: WebhookDeliveryInfo[] }>(c, q);
export const webhookDelivery = (c: Client, id: string) => R.webhookDelivery<{ delivery: WebhookDeliveryInfo }>(c, id);
export const redeliverWebhook = (c: Client, id: string) => R.redeliverWebhook<{ delivery: WebhookDeliveryInfo }>(c, id);

// The receiver's side: verify the signature, the replay window and the body; dedupe on event.id.
export { verifyWebhook, signWebhook, type VerifyWebhookInput, type VerifyWebhookResult } from '@agentkubeapp/spec/node';
export { WEBHOOK_EVENTS, WEBHOOK_EVENT_TEXT, WEBHOOK_HEADERS, WEBHOOK_PING, WEBHOOK_TOLERANCE_S, type WebhookEvent, type WebhookEventType } from '@agentkubeapp/spec';
