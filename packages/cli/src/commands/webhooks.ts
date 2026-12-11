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
  addWebhook, redeliverWebhook, removeWebhook, rotateWebhookSecret, testWebhook, updateWebhook, webhookDeliveries, webhookDelivery, webhooks as webhooksView,
  words, type WebhookDeliveryInfo, type WebhookEndpointInfo,
} from '@agentkubeapp/core';
import { usageOf } from '../commands.js';
import { client, confirm, failed, json, plural, when, type Ctx } from './context.js';

const USAGE = usageOf('webhooks', 'webhooks add', 'webhooks update', 'webhooks enable', 'webhooks remove', 'webhooks rotate', 'webhooks test', 'webhooks deliveries', 'webhooks delivery', 'webhooks redeliver');
const listOf = (v: string) => Array.from(new Set(v.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean)));

function endpointLines(ctx: Ctx, e: WebhookEndpointInfo): string {
  const { ui } = ctx;
  const state = e.enabled ? ui.green(words('webhooks.state.enabled', 'cli')) : ui.grey(words('webhooks.state.disabled', 'cli'));
  return `  ${ui.white(e.id)}  ${state}\n    ${e.url}\n    ${ui.grey('Events')} ${e.events.includes('*') ? words('webhooks.allEvents', 'cli') : e.events.join(', ')}${e.description ? `\n    ${ui.grey(e.description)}` : ''}${e.previousSecretUntil ? `\n    ${ui.amber(words('webhooks.previousSecret', 'cli', { until: e.previousSecretUntil }))}` : ''}\n`;
}

function deliveryLine(ctx: Ctx, d: WebhookDeliveryInfo): string {
  const { ui } = ctx;
  const last = d.attempts[d.attempts.length - 1];
  const state = d.state === 'delivered' ? ui.green(d.state) : d.state === 'failed' ? ui.amber(d.state) : ui.grey(d.state);
  const tail = [last?.status ? `HTTP ${last.status}` : '', last?.error && !last.status ? last.error : '', plural(d.attempts.length, 'attempt'), d.nextAt ? `next ${when(d.nextAt)}` : ''].filter(Boolean).join(' · ');
  // the server marks a delivery whose endpoint is gone (it refuses redeliver for it)
  const removed = d.endpointRemoved ? `  ${ui.grey(`[${words('webhooks.endpointRemoved', 'cli')}]`)}` : '';
  return `  ${ui.white(d.id)}  ${d.event.type}  ${state}  ${ui.grey(`${when(d.created)} · ${d.endpoint} · ${tail}`)}${removed}\n`;
}

/** The secret, printed once with the server's note. */
function secretLines(ctx: Ctx, secret: string, note: string): string {
  return `  ${ctx.ui.grey('Secret')}  ${secret}\n  ${ctx.ui.needs(note)}\n`;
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
      io.out(v.endpoints.length ? v.endpoints.map((e) => endpointLines(ctx, e)).join('\n') : `  ${words('webhooks.noEndpoints', 'cli')}\n  ${ui.grey('Add one: aka webhooks add https://example.com/hooks --events session.waiting_human,inbox.decided')}\n`);
      io.out(`\n  ${ui.grey('Events:')}\n${v.events.map((e) => `    ${e.type.padEnd(22)} ${ui.grey(e.text)}`).join('\n')}\n`);
      return 0;
    }
    if (sub === 'add') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks add'));
      const r = await addWebhook(c, { url: arg, ...(events ? { events } : {}), ...(flags.description !== undefined ? { description: flags.description } : {}) });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(words('webhooks.added', 'cli', { id: r.endpoint.id }))}\n${endpointLines(ctx, r.endpoint)}${secretLines(ctx, r.secret, r.note)}`);
      return 0;
    }
    if (sub === 'update') {
      if (!arg || extra.length || (flags.url === undefined && !events && flags.description === undefined)) throw ctx.usage(usageOf('webhooks update'));
      const r = await updateWebhook(c, arg, { ...(flags.url !== undefined ? { url: flags.url } : {}), ...(events ? { events } : {}), ...(flags.description !== undefined ? { description: flags.description } : {}) });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(words('webhooks.saved', 'cli', { id: r.endpoint.id }))}\n${endpointLines(ctx, r.endpoint)}`);
      return 0;
    }
    if (sub === 'enable' || sub === 'disable') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks enable'));
      const r = await updateWebhook(c, arg, { enabled: sub === 'enable' });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(words(sub === 'enable' ? 'webhooks.enabledDone' : 'webhooks.disabledDone', 'cli', { id: r.endpoint.id }))}\n`);
      return 0;
    }
    if (sub === 'remove') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks remove'));
      if (!(await confirm(ctx, words('webhooks.removeQuestion', 'cli', { id: arg }), { no: words('webhooks.nothingChanged', 'cli') }))) return 1;
      const r = await removeWebhook(c, arg);
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(words('webhooks.removed', 'cli', { id: r.removed }))}\n`);
      return 0;
    }
    if (sub === 'rotate') {
      if (!arg || extra.length) throw ctx.usage(usageOf('webhooks rotate'));
      const q = words(flags.now ? 'webhooks.rotateNowQuestion' : 'webhooks.rotateQuestion', 'cli', { id: arg });
      if (!(await confirm(ctx, q, { no: words('webhooks.nothingChanged', 'cli') }))) return 1;
      const r = await rotateWebhookSecret(c, arg, { now: !!flags.now });
      if (json(ctx, r)) return 0;
      io.out(`  ${ui.ok(words('webhooks.newSecret', 'cli', { id: r.endpoint.id }))}\n${secretLines(ctx, r.secret, r.note)}`);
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
      io.out(r.deliveries.length ? r.deliveries.map((d) => deliveryLine(ctx, d)).join('') : `  ${ui.grey(words('webhooks.noDeliveries', 'cli'))}\n`);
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
