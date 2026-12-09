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
import type { WebhookEvent } from '@agentkubeapp/spec';

const enc = encodeURIComponent;
export interface WebhookEndpointInfo { id: string; url: string; events: string[]; description?: string; enabled: boolean; created: string; updated: string; /** While a rotated secret still signs. */ previousSecretUntil?: string }
export interface WebhooksView { events: Array<{ type: string; text: string }>; endpoints: WebhookEndpointInfo[] }
/** Create and rotate: the secret is in this answer only. */
export interface WebhookSecretAnswer { endpoint: WebhookEndpointInfo; secret: string; note: string }
export interface WebhookAttemptInfo { at: string; ms: number; status?: number; error?: string }
export interface WebhookDeliveryInfo { id: string; endpoint: string; event: WebhookEvent<string>; state: 'pending' | 'delivered' | 'failed'; attempts: WebhookAttemptInfo[]; created: string; nextAt?: string; redeliveryOf?: string }
export interface WebhookEndpointInput { url?: string; events?: string[]; description?: string; enabled?: boolean }

export const webhooks = (c: Client) => c.request<WebhooksView>('GET', '/api/webhooks');
export const addWebhook = (c: Client, e: WebhookEndpointInput & { url: string }) => c.request<WebhookSecretAnswer>('POST', '/api/webhooks', e);
export const updateWebhook = (c: Client, id: string, e: WebhookEndpointInput) => c.request<{ endpoint: WebhookEndpointInfo }>('PATCH', `/api/webhooks/${enc(id)}`, e);
export const removeWebhook = (c: Client, id: string) => c.request<{ ok: true; removed: string }>('DELETE', `/api/webhooks/${enc(id)}`);
export const rotateWebhookSecret = (c: Client, id: string, o: { now?: boolean } = {}) => c.request<WebhookSecretAnswer>('POST', `/api/webhooks/${enc(id)}/rotate`, o.now ? { now: true } : {});
export const testWebhook = (c: Client, id: string) => c.request<{ delivery: WebhookDeliveryInfo }>('POST', `/api/webhooks/${enc(id)}/test`, {});
export const webhookDeliveries = (c: Client, q: { endpoint?: string; state?: string; event?: string; limit?: number } = {}) => {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return c.request<{ deliveries: WebhookDeliveryInfo[] }>('GET', `/api/webhooks/deliveries${qs ? `?${qs}` : ''}`);
};
export const webhookDelivery = (c: Client, id: string) => c.request<{ delivery: WebhookDeliveryInfo }>('GET', `/api/webhooks/deliveries/${enc(id)}`);
export const redeliverWebhook = (c: Client, id: string) => c.request<{ delivery: WebhookDeliveryInfo }>('POST', `/api/webhooks/deliveries/${enc(id)}/redeliver`, {});

// The receiver's side: verify the signature, the replay window and the body; dedupe on event.id.
export { verifyWebhook, signWebhook, type VerifyWebhookInput, type VerifyWebhookResult } from '@agentkubeapp/spec/node';
export { WEBHOOK_EVENTS, WEBHOOK_EVENT_TEXT, WEBHOOK_HEADERS, WEBHOOK_PING, WEBHOOK_TOLERANCE_S, type WebhookEvent, type WebhookEventType } from '@agentkubeapp/spec';
