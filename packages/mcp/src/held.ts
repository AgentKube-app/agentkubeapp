// A tool that waits for packages held for a security advisory: what the AI app says (every app), and what the card shows in
// an app on CARD_APPROVE_APPS. Only a person approves: the server's proof of their press goes to the card alone (a result's
// _meta), never into the text or the structured content, which the app's model reads.
import { mcpSignInNeed, words, type AgentChatWaiting, type McpServer } from '@agentkubeapp/core';
import { DEFAULT_PROJECT, mcpSignInLink } from '@agentkubeapp/spec';

type Held = NonNullable<AgentChatWaiting['held']>;
type Waiting = Partial<AgentChatWaiting>;

/** The AI apps whose card may approve a held package, by the name their sign-in records. An app goes here only when its own
 *  documentation says a tool result's _meta is kept from the model and that a card may call tools. None is on the list yet.
 *  Every app not here gets the link. */
export const CARD_APPROVE_APPS: readonly string[] = [];

/** A page of the console: `path` in `project` (the default one has no prefix). */
const consoleLink = (publicUrl: string, path: string, project?: string): string =>
  `${publicUrl.replace(/\/+$/, '')}/console${project && project !== DEFAULT_PROJECT ? `/p/${encodeURIComponent(project)}` : ''}${path}`;
/** The conversation in the console, where its approval card is. */
export const conversationLink = (publicUrl: string, conversation: string, project?: string): string => consoleLink(publicUrl, `/conversations?c=${encodeURIComponent(conversation)}`, project);
/** Where a person adds a key's value: the console's Settings › Secrets & Credentials. An app never takes one. */
export const secretsLink = (publicUrl: string): string => consoleLink(publicUrl, '/settings/keys-and-secrets');
/** A tool that did not run because nobody is signed in to its MCP server's company: the sentence, and the link to our page
 *  for someone who may; for anyone else, who has to. */
export function signInTextOf(v: unknown): string | undefined {
  const need = mcpSignInNeed(v); if (!need) return undefined;
  const { may, link } = v as { may?: unknown; link?: unknown };
  return `${words('mcp.signIn.tool', 'sdk', { company: need.company, tool: need.tool })}\n${may === true && typeof link === 'string' ? `[${words('mcp.signIn.to', 'sdk', { company: need.company })}](${link})` : words('mcp.signIn.person', 'sdk', { company: need.company })}`;
}
/** Above a list of MCP servers: for each one that needs a sign-in or a key, the sentence, and the link (or who may). */
export function serverNeedsText(data: unknown, publicUrl: string | undefined): string | undefined {
  const list = (data as { servers?: unknown } | null)?.servers;
  const lines = (Array.isArray(list) ? list as McpServer[] : []).flatMap((s) => {
    const { signIn: v, keyNeeded: k } = s;
    const link = (text: string, to: string) => `[${text}](${to})`;
    if (k) return [[k.text, ...(!k.can.allowed ? [k.can.title] : publicUrl ? [link(k.can.title, consoleLink(publicUrl, '/settings/mcp'))] : [])].join('\n')];
    if (v && v.state !== 'signed-in') return [[v.text, ...(!v.can.allowed ? [v.can.title] : publicUrl ? [link(words('mcp.signIn.to', 'sdk', { company: v.company }), mcpSignInLink(publicUrl, s.name))] : [])].join('\n')];
    return [];
  });
  return lines.length ? lines.join('\n\n') : undefined;
}
/** The Inbox item in the console. */
export const inboxLink = (publicUrl: string, id: string): string => consoleLink(publicUrl, `/inbox/${encodeURIComponent(id)}`);

/** "high", "critical" or "high or critical". */
const severityOf = (held: Held): string => {
  const all = new Set(held.flatMap((p) => (p.advisories ?? []).map((a) => a.severity)));
  return ['high', 'critical'].filter((s) => all.has(s)).join(' or ') || 'high or critical';
};
const nameOf = (p: Held[number]): string => `${p.name} ${p.version}`;

/** What an AI app says for held packages: which, who has to approve, where (`link`), and that the app cannot. `inChat`: the
 *  organization has no console, so a person who may approve is asked in the chat, and the app sends their decision on the
 *  Inbox item. Undefined when the server did not say the packages or the approver (the other waiting words then stand). */
export function heldTextOf(w: Waiting, conversation: string, link?: string, inChat = false): string | undefined {
  if (!w.held?.length || !w.approver) return undefined;
  const names = w.held.map(nameOf);
  const packages = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const what = words(names.length > 1 ? 'heldApproval.app.have' : w.held[0].advisories?.length === 1 ? 'heldApproval.app.hasOne' : 'heldApproval.app.has', 'sdk', { packages, severity: severityOf(w.held) });
  if (inChat && w.approver.you && w.inboxItem) return [
    words('heldApproval.app.approveYou', 'sdk', { what }),
    ...w.held.map((p) => words('heldApproval.app.advisoriesOf', 'sdk', { package: nameOf(p), advisories: (p.advisories ?? []).map((a) => `${a.id} (${a.severity})`).join(', ') || severityOf([p]) })),
    words('heldApproval.app.askPerson', 'sdk', { item: w.inboxItem }),
    words('agentChat.afterApprovalInApp', 'sdk', { id: conversation }),
  ].join('\n');
  return [
    w.approver.you ? words('heldApproval.app.approveYou', 'sdk', { what }) : words('heldApproval.app.approveOther', 'sdk', { who: w.approver.who, what }),
    ...(w.approver.you && link ? [words('heldApproval.app.open', 'sdk', { link }), words('heldApproval.app.linkOpens', 'sdk')] : [words('heldApproval.app.inInbox', 'sdk')]),
    `${words('heldApproval.app.notByApp', 'sdk')} ${words('agentChat.afterApprovalInApp', 'sdk', { id: conversation })}`,
  ].join('\n');
}

/** What the card shows and sends for a held package. Every text is here, so the card itself has none. */
export interface HeldCard {
  /** The Inbox item, and the proof its Approve button sends. */
  id: string; press: string;
  title: string; why: string; packages: Array<{ name: string; note: string }>;
  words: {
    badge: string; packages: string; approve: string; changes: string; approvedBadge: string; approvedTitle: string; approvedNext: string;
    changesBadge: string; changesTitle: string; changesNext: string; refusedBadge: string; refusedTitle: string; notSent: string;
  };
}
/** The card's data, only for a person who may approve and only with the server's `press`. */
export function heldCardOf(w: Waiting | undefined, press: string | undefined, tool: string): HeldCard | undefined {
  if (!w?.inboxItem || !press || !w.approver?.you) return undefined;
  const held = w.held ?? [];
  const n = held.length;
  const t = (key: Parameters<typeof words>[0], vars?: Record<string, string | number>) => words(key, 'sdk', vars);
  return {
    id: w.inboxItem, press,
    title: n ? t(n === 1 ? 'heldApproval.app.card.askOne' : 'heldApproval.app.card.ask', { n, tool }) : w.title ?? '',
    why: n ? t(n === 1 ? 'heldApproval.app.card.whyOne' : 'heldApproval.app.card.why', { severity: severityOf(held) }) : '',
    packages: held.map((p) => ({ name: nameOf(p), note: p.advisories?.length === 1 ? t('heldApproval.app.card.advisory') : t('heldApproval.app.card.advisories', { n: p.advisories?.length ?? 0 }) })),
    words: {
      badge: t('heldApproval.app.card.badge'), packages: t('heldApproval.app.card.packages'), approve: t('heldApproval.app.card.approve'), changes: t('heldApproval.app.card.changes'),
      approvedBadge: t('heldApproval.app.card.approvedBadge'), approvedTitle: n ? t(n === 1 ? 'heldApproval.app.card.approvedOne' : 'heldApproval.app.card.approved', { n }) : t('heldApproval.app.card.approvedAny'), approvedNext: t(n === 1 ? 'heldApproval.app.card.approvedNextOne' : 'heldApproval.app.card.approvedNext', { tool }),
      changesBadge: t('heldApproval.app.card.changesBadge'), changesTitle: t('heldApproval.app.card.changesTitle'), changesNext: t('heldApproval.app.card.changesNext', { tool }),
      refusedBadge: t('heldApproval.app.card.refusedBadge'), refusedTitle: t('heldApproval.app.card.refusedTitle'), notSent: t('heldApproval.app.card.notSent'),
    },
  };
}
