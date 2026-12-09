// `aka webhooks` (G2, outbound webhooks): the organization's endpoints, their delivery log and redeliver, on the same routes
// a console screen would use (GET/POST/PATCH/DELETE /api/webhooks…). Everything is the server's: the events, the checks
// and their texts, signing, retries, who may. A secret is printed once (add, rotate) and never again.
//   aka webhooks [--json]                                      the endpoints and the events they may ask for
//   aka webhooks add <url> [--events a,b|*] [--description …]   a new endpoint; its secret, once
//   aka webhooks update <id> [--url …] [--events …] [--description …]
//   aka webhooks enable|disable <id>
//   aka webhooks remove <id> [--yes]                           asks first
//   aka webhooks rotate <id> [--now] [--yes]                   a new secret, once (the old one signs too for 24 h unless --now)
//   aka webhooks test <id>                                     a signed `ping`, and how it went
//   aka webhooks deliveries [--endpoint <id>] [--state pending|delivered|failed] [--event <type>] [--limit <n>]
//   aka webhooks delivery <id>                                 one delivery and its attempts
//   aka webhooks redeliver <delivery-id>                       the same event (same id) again
import {
  ApiError, addWebhook, redeliverWebhook, removeWebhook, rotateWebhookSecret, testWebhook, updateWebhook, webhookDeliveries, webhookDelivery, webhooks as webhooksView,
  type WebhookDeliveryInfo, type WebhookEndpointInfo,
} from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, json, when, type Ctx } from './context.js';

const USAGE = usageOf('webhooks', 'webhooks add', 'webhooks update', 'webhooks enable', 'webhooks remove', 'webhooks rotate', 'webhooks test', 'webhooks deliveries', 'webhooks delivery', 'webhooks redeliver');
const listOf = (v: string) => Array.from(new Set(v.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean)));

/** A refused or failed call: the server's text (exit 1); a signed-out answer goes to the usual handler. */
function failed(ctx: Ctx, e: unknown): number {
  if (!(e instanceof ApiError) || e.status === 401) throw e;
  ctx.io.err(`${ctx.ui.fail(e.message)}\n`);
  return 1;
}

function endpointLines(ctx: Ctx, e: WebhookEndpointInfo): string {
  const { ui } = ctx;
  const state = e.enabled ? ui.green('enabled') : ui.grey('disabled');
  return `  ${ui.white(e.id)}  ${state}\n    ${e.url}\n    ${ui.grey('Events')} ${e.events.includes('*') ? 'all' : e.events.join(', ')}${e.description ? `\n    ${ui.grey(e.description)}` : ''}${e.previousSecretUntil ? `\n    ${ui.amber(`The previous secret also signs until ${e.previousSecretUntil}`)}` : ''}\n`;
}

function deliveryLine(ctx: Ctx, d: WebhookDeliveryInfo): string {
  const { ui } = ctx;
  const last = d.attempts[d.attempts.length - 1];
  const state = d.state === 'delivered' ? ui.green(d.state) : d.state === 'failed' ? ui.amber(d.state) : ui.grey(d.state);
  const tail = [last?.status ? `HTTP ${last.status}` : '', last?.error && !last.status ? last.error : '', `${d.attempts.length} attempt${d.attempts.length === 1 ? '' : 's'}`, d.nextAt ? `next ${when(d.nextAt)}` : ''].filter(Boolean).join(' · ');
  return `  ${ui.white(d.id)}  ${d.event.type}  ${state}  ${ui.grey(`${when(d.created)} · ${d.endpoint} · ${tail}`)}\n`;
}

/** The secret, printed once with the server's note. */
function secretLines(ctx: Ctx, secret: string, note: string): string {
  return `  ${ctx.ui.grey('Secret')}  ${secret}\n  ${ctx.ui.needs(note)}\n`;
}

async function confirm(ctx: Ctx, q: string): Promise<boolean> {
  if (ctx.flags.yes) return true;
  const a = ((await ctx.io.ask(`  ${ctx.ui.needs(q)} ${ctx.ui.grey('[y/N]')} `)) ?? '').trim().toLowerCase();
  if (a === 'y' || a === 'yes') return true;
  ctx.io.out(`  ${ctx.ui.grey('Nothing changed.')}\n`);
  return false;
}

export async function webhooks(ctx: Ctx): Promise<number> {
  const { ui, io, flags } = ctx;
  const [, sub, arg, ...extra] = ctx.words;
  const c = client(ctx);
  const events = flags.events !== undefined ? listOf(flags.events) : undefined;
  try {
    if (!sub) {
      const v = await webhooksView(c);
      if (json(ctx, v)) return 0;
      io.out(v.endpoints.length ? v.endpoints.map((e) => endpointLines(ctx, e)).join('\n') : `  No webhook endpoints yet.\n  ${ui.grey('Add one: aka webhooks add https://example.com/hooks --events session.waiting_human,inbox.decided')}\n`);
      io.out(`\n  ${ui.grey('Events:')}\n${v.events.map((e) => `    ${e.type.padEnd(22)} ${ui.grey(e.text)}`).join('\n')}\n`);
      return 0;
    }
    if (sub === 'add') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks add'));
      const r = await addWebhook(c, { url: arg, ...(events ? { events } : {}), ...(flags.description !== undefined ? { description: flags.description } : {}) });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`Endpoint ${r.endpoint.id} added`)}\n${endpointLines(ctx, r.endpoint)}${secretLines(ctx, r.secret, r.note)}`);
      return 0;
    }
    if (sub === 'update') {
      if (!arg || extra.length || (flags.url === undefined && !events && flags.description === undefined)) throw ctx.usage(usageOf('webhooks update'));
      const r = await updateWebhook(c, arg, { ...(flags.url !== undefined ? { url: flags.url } : {}), ...(events ? { events } : {}), ...(flags.description !== undefined ? { description: flags.description } : {}) });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`Endpoint ${r.endpoint.id} saved`)}\n${endpointLines(ctx, r.endpoint)}`);
      return 0;
    }
    if (sub === 'enable' || sub === 'disable') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks enable'));
      const r = await updateWebhook(c, arg, { enabled: sub === 'enable' });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`Endpoint ${r.endpoint.id} ${sub}d`)}\n`);
      return 0;
    }
    if (sub === 'remove') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks remove'));
      if (!(await confirm(ctx, `Remove the webhook endpoint ${arg}? It gets no more events; its waiting deliveries end.`))) return 1;
      const r = await removeWebhook(c, arg);
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`Endpoint ${r.removed} removed`)}\n`);
      return 0;
    }
    if (sub === 'rotate') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks rotate'));
      const q = flags.now ? `Make a new secret for ${arg} and stop the old one now? Deliveries fail verification until your receiver has the new one.` : `Make a new secret for ${arg}? The old one also signs for 24 hours.`;
      if (!(await confirm(ctx, q))) return 1;
      const r = await rotateWebhookSecret(c, arg, { now: !!flags.now });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(`New secret for ${r.endpoint.id}`)}\n${secretLines(ctx, r.secret, r.note)}`);
      return 0;
    }
    if (sub === 'test') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks test'));
      const r = await testWebhook(c, arg);
      if (json(ctx, r)) return 0;
      io.out(deliveryLine(ctx, r.delivery));
      return r.delivery.state === 'delivered' ? 0 : 1;
    }
    if (sub === 'deliveries') {
      if (arg || extra.length) throw ctx.usage(usageOf('webhooks deliveries'));
      const limit = flags.limit !== undefined ? Number(flags.limit) : undefined;
      if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw ctx.usage('--limit is a whole number above 0');
      const r = await webhookDeliveries(c, { ...(flags.endpoint ? { endpoint: flags.endpoint } : {}), ...(flags.state ? { state: flags.state } : {}), ...(flags.event ? { event: flags.event } : {}), ...(limit ? { limit } : {}) });
      if (json(ctx, r)) return 0;
      io.out(r.deliveries.length ? r.deliveries.map((d) => deliveryLine(ctx, d)).join('') : `  ${ui.grey('No deliveries.')}\n`);
      return 0;
    }
    if (sub === 'delivery') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks delivery'));
      const r = await webhookDelivery(c, arg);
      if (json(ctx, r)) return 0;
      const d = r.delivery;
      io.out(`${deliveryLine(ctx, d)}    ${ui.grey('Event')} ${d.event.id} ${ui.grey(JSON.stringify(d.event.data))}\n${d.attempts.map((a, i) => `    ${i + 1}. ${when(a.at)} ${a.status ? `HTTP ${a.status}` : ''}${a.error ? ` ${ui.amber(a.error)}` : ''} ${ui.grey(`${a.ms} ms`)}\n`).join('')}`);
      return 0;
    }
    if (sub === 'redeliver') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks redeliver'));
      const r = await redeliverWebhook(c, arg);
      if (json(ctx, r)) return 0;
      io.out(deliveryLine(ctx, r.delivery));
      return r.delivery.state === 'failed' ? 1 : 0;
    }
  } catch (e) { return failed(ctx, e); }
  throw ctx.usage(USAGE);
}
