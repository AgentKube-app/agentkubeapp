// The tool card for AI apps that show MCP Apps (the MCP extension io.modelcontextprotocol/ui, SEP-1865, spec 2026-01-26:
// https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx). One ui:// resource for
// every tool (each tool's _meta.ui.resourceUri names it); the host shows it in a sandboxed frame after the tool runs and
// sends it the tool's result (ui/notifications/tool-result). What the card shows rides in the result's _meta under
// CARD_META_KEY, so the text part (what the model and text-only apps read) is untouched. The card loads nothing: its
// HTML, CSS, script and logo are all here, and the Docs link opens through the host (ui/open-link).
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { MCP_DOCS_URL, descriptionOf } from './describe.js';
import { LOGO_MARK_SVG } from './logo.js';
import { titleOf } from './adapter.js';
import type { HeldCard } from './held.js';
import { openChatSummaryOf } from './open-chat.js';
import type { TeamCard } from './team.js';
import type { ToolEntry } from './tool.js';

/** The card's address, the same for every tool. */
export const CARD_URI = 'ui://agentkube.app/card.html';
/** The MCP Apps HTML type. */
export const CARD_MIME = 'text/html;profile=mcp-app';
/** Where the card's data sits in a tool result's _meta. */
export const CARD_META_KEY = 'agentkube.app/card';
/** The MCP Apps protocol version the card speaks. */
export const CARD_PROTOCOL = '2026-01-26';

/** What the card shows for one call. */
export interface CardData {
  /** The tool's name as words: "Save agent file". */
  title: string;
  /** The registry's does-line (its first clause). */
  does: string;
  /** Read only, or changes things. */
  effect: 'read' | 'change';
  /** The same command in the CLI: "aka agent <name> steps set". */
  aka: string;
  /** The tool's place in docs/mcp.md. */
  docs: string;
  /** One line on what happened. */
  summary: string;
  /** The call was refused. */
  error: boolean;
  /** The AI app the Audit log names in From (the connection's app), when the site said. */
  from?: string;
  /** Packages wait for this person's approval: the card asks, with buttons, instead of the lines above (held.ts). */
  hold?: HeldCard;
  /** The conversation has a team: what each worker is doing, in the place of the summary line (team.ts). */
  team?: TeamCard;
}

/** save_agent_file → "Save agent file". */
export const cardTitleOf = (t: ToolEntry): string => {
  const s = t.name.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const PAST: Record<string, string> = {
  save: 'Saved', approve: 'Approved', request: 'Asked for changes on', attach: 'Attached', test: 'Tested', show: 'Opened', golive: 'Made',
};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** One line on what happened, from the call's own input and answer (never from the text part). */
export function summaryOf(t: ToolEntry, input: Record<string, unknown>, result: CallToolResult): string {
  if (result.isError) return 'Not done. The answer says why.';
  const s = (result.structuredContent ?? {}) as Record<string, unknown>;
  if (s.signIn && s.ok === false) return 'Not done. The answer says why.';
  const open = openChatSummaryOf(s, str(input.name));
  if (open) return open;
  const where = str(input.project) ? ` in ${str(input.project)}` : '';
  const subject = str(s.path) ?? str(input.path)
    ?? (t.name === 'save_agent_file' && str(input.name) ? `agents/${str(input.name)}.md` : undefined)
    ?? (t.name === 'save_skill' && str(input.name) ? `skills/${str(input.name)}/SKILL.md` : undefined)
    ?? str(input.name) ?? str(input.tool) ?? str(input.id) ?? str(input.type);
  if (t.hint === 'read') {
    const list = Object.values(s).find(Array.isArray) as unknown[] | undefined;
    if (list && !subject) return `Found ${list.length}${where}.`;
    return subject ? `Read ${subject}${where}.` : `Done${where}.`;
  }
  const verb = PAST[t.name.split('_')[0]] ?? 'Done:';
  return subject ? `${verb} ${subject}${where}.` : `Done${where}.`;
}

/** The card's data for one call. */
export function cardDataOf(t: ToolEntry, input: Record<string, unknown>, result: CallToolResult, from?: string): CardData {
  const first = descriptionOf(t).split('\n')[0];
  return {
    title: cardTitleOf(t),
    does: first.charAt(0).toUpperCase() + first.slice(1),
    effect: t.hint === 'read' ? 'read' : 'change',
    aka: titleOf(t),
    docs: `${MCP_DOCS_URL}#${t.name}`,
    summary: summaryOf(t, input, result),
    error: !!result.isError,
    ...(from ? { from } : {}),
  };
}

/** The result with the card's data added to its _meta; content and structuredContent are left as they are. */
export const withCard = (result: CallToolResult, data: CardData): CallToolResult =>
  ({ ...result, _meta: { ...(result._meta ?? {}), [CARD_META_KEY]: data } });

/** A tool's _meta: the card it shows. */
export const toolCardMeta = () => ({ ui: { resourceUri: CARD_URI } });

/** Where the card is served from (the MCP Apps `ui.domain`, the same field name in ChatGPT): AgentKube.app's site. */
export const CARD_DOMAIN = 'https://agentkube.app';
/** The card resource's _meta (MCP Apps `ui`, the names ChatGPT reads too): no border, its domain, and its CSP. The card
 *  loads nothing (no fetch, no image, font or script from an address; the Docs link opens through the host), so it
 *  allows no connect or resource domain, and no frame. */
export const cardResourceMeta = () => ({
  ui: { prefersBorder: false, domain: CARD_DOMAIN, csp: { connectDomains: [] as string[], resourceDomains: [] as string[] } },
});

// The card's script: the MCP Apps handshake over postMessage (JSON-RPC 2.0), then it draws each tool result it is sent.
const SCRIPT = `
(function () {
  var KEY = ${JSON.stringify(CARD_META_KEY)};
  var next = 0, waiting = {}, hostName = '', last = null, watched = false;
  var $ = function (id) { return document.getElementById(id); };
  function send(m) { window.parent.postMessage(Object.assign({ jsonrpc: '2.0' }, m), '*'); }
  function ask(method, params) { var id = ++next; send({ id: id, method: method, params: params }); return new Promise(function (ok) { waiting[id] = ok; }); }
  function put(id, text) { $(id).textContent = text || ''; }
  function tell(method, params) { send({ method: method, params: params || {} }); }
  function size() { var r = document.documentElement.getBoundingClientRect(); tell('ui/notifications/size-changed', { width: Math.ceil(r.width), height: Math.ceil(r.height) }); }
  function context(c) {
    if (!c) return;
    if (c.theme === 'light' || c.theme === 'dark') document.documentElement.setAttribute('data-theme', c.theme);
    var v = c.styles && c.styles.variables;
    if (v) for (var k in v) if (v[k] && k.indexOf('--') === 0) document.documentElement.style.setProperty(k, v[k]);
  }
  // a decision was made (or refused): its badge, title and words, no buttons
  function decided(kind, badge, title, text) {
    put('hold-badge', badge); $('hold-badge').className = 'badge ' + kind;
    put('hold-title', title); put('hold-why', text);
    $('hold-packages').hidden = true; $('hold-buttons').hidden = true; $('hold-note').hidden = true;
    $('hold-title').focus();
    size();
  }
  function decide(h, approve) {
    $('approve').disabled = $('changes').disabled = true;
    $('hold-note').hidden = true;
    ask('tools/call', approve ? { name: 'approve_inbox_item', arguments: { id: h.id, press: h.press } } : { name: 'request_changes', arguments: { id: h.id } }).then(function (r) {
      var w = h.words;
      // the app did not pass it on: nothing was decided, so the buttons come back
      if (!r || !r.content) { $('approve').disabled = $('changes').disabled = false; put('hold-note', w.notSent); $('hold-note').hidden = false; $(approve ? 'approve' : 'changes').focus(); size(); return; }
      if (r.isError) decided('error', w.refusedBadge, w.refusedTitle, r.content.map(function (c) { return c.text || ''; }).join('\\n'));
      else if (approve) decided('read', w.approvedBadge, w.approvedTitle, w.approvedNext);
      else decided('change', w.changesBadge, w.changesTitle, w.changesNext);
    });
  }
  function hold(h) {
    put('hold-badge', h.words.badge); $('hold-badge').className = 'badge change'; $('hold-badge').hidden = false;
    put('hold-title', h.title); put('hold-why', h.why);
    var list = $('hold-packages');
    list.textContent = ''; list.hidden = !h.packages.length; list.setAttribute('aria-label', h.words.packages);
    h.packages.forEach(function (p) {
      var li = document.createElement('li'), name = document.createElement('code'), note = document.createElement('span');
      name.textContent = p.name; note.textContent = p.note;
      li.appendChild(name); li.appendChild(note); list.appendChild(li);
    });
    put('approve', h.words.approve); put('changes', h.words.changes);
    $('approve').disabled = $('changes').disabled = false;
    $('hold-buttons').hidden = false; $('hold-note').hidden = true; $('hold').hidden = false;
    $('approve').onclick = function () { decide(h, true); };
    $('changes').onclick = function () { decide(h, false); };
    document.body.className = 'ready hold';
    size();
    watch();
  }
  // the lines wrap again at another width: the host is told the new height
  function watch() { if (window.ResizeObserver && !watched) { watched = true; new ResizeObserver(size).observe(document.body); } }
  // a time as the person's own device writes it, with its date when that is another day than the answer's
  function clock(at, now) {
    var d = new Date(at);
    return (d.toDateString() === new Date(now).toDateString() ? '' : d.toLocaleDateString() + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function part(li, tag, text, kind) { if (!text) return; var e = document.createElement(tag); e.textContent = text; if (kind) e.className = kind; li.appendChild(e); }
  // a list longer than its room scrolls: then it is a stop for the keyboard
  function stops() { ['team-rows', 'team-hands'].forEach(function (id) { var e = $(id); e.tabIndex = e.scrollHeight > e.clientHeight ? 0 : -1; }); }
  function team(t) {
    put('team-sum', t.summary);
    put('team-meta', t.lead.concat(t.asOf.split('{time}').join(clock(t.at, t.at))).join(' · '));
    var rows = $('team-rows'), hands = $('team-hands'), h = t.handovers;
    rows.textContent = ''; rows.setAttribute('aria-label', t.label);
    t.rows.forEach(function (w) {
      var li = document.createElement('li');
      part(li, 'b', w.name); part(li, 'span', w.state, 'is-' + w.kind); part(li, 'span', w.runs, 'runs'); part(li, 'small', w.text);
      rows.appendChild(li);
    });
    $('team-more').hidden = !h; hands.textContent = '';
    if (h) {
      put('team-count', h.count); hands.setAttribute('aria-label', h.label);
      h.rows.forEach(function (r) {
        var li = document.createElement('li');
        part(li, 'time', clock(r.at, t.at)); part(li, 'span', r.text, r.kind && 'is-' + r.kind);
        hands.appendChild(li);
      });
    }
    watch();
  }
  function draw(result) {
    var d = result && result._meta && result._meta[KEY];
    if (!d) return;
    last = d;
    if (d.hold) { hold(d.hold); return; }
    $('title').textContent = d.title || '';
    $('does').textContent = d.does || '';
    var b = $('badge');
    b.textContent = d.effect === 'read' ? 'Read only' : 'Changes things';
    b.className = 'badge ' + (d.effect === 'read' ? 'read' : 'change');
    $('aka').textContent = d.aka || '';
    $('summary').textContent = d.summary || '';
    $('summary').className = 'summary' + (d.error ? ' error' : '');
    $('audit').textContent = 'Shows in the Audit log with From: ' + (d.from || hostName || 'this AI app');
    $('team').hidden = !d.team; $('summary').hidden = !!d.team;
    if (d.team) team(d.team);
    document.body.className = d.team ? 'ready team' : 'ready';
    stops();
    size();
  }
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && !m.method) { var ok = waiting[m.id]; delete waiting[m.id]; if (ok) ok(m.result || {}); return; }
    if (m.method === 'ui/notifications/tool-result') draw(m.params);
    else if (m.method === 'ui/notifications/host-context-changed') context(m.params);
    else if (m.id !== undefined) send({ id: m.id, result: {} });
  });
  $('team-more').addEventListener('toggle', function () { stops(); size(); });
  $('docs').addEventListener('click', function (e) {
    e.preventDefault();
    if (last && last.docs) ask('ui/open-link', { url: last.docs });
  });
  ask('ui/initialize', { appInfo: { name: 'AgentKube.app card', version: '1' }, appCapabilities: {}, protocolVersion: ${JSON.stringify(CARD_PROTOCOL)} }).then(function (r) {
    context(r.hostContext);
    hostName = (r.hostInfo && (r.hostInfo.title || r.hostInfo.name)) || '';
    tell('ui/notifications/initialized');
    size();
  });
})();
`;

const STYLE = `
:root{--ak-bg:#fff;--ak-ink:#1c1c1b;--ak-muted:#6b6b68;--ak-line:#e4e4e0;--ak-accent:#3b5fc6;--ak-eye:#fff;
--ak-amber-bg:#fdf1dc;--ak-amber:#8a5a00;--ak-green-bg:#e3f4e6;--ak-green:#1f6b33;--ak-red:#b3261e;color-scheme:light}
:root[data-theme=dark]{--ak-bg:#1e1e1d;--ak-ink:#ececeb;--ak-muted:#a3a39e;--ak-line:#3a3a38;--ak-accent:#8eabf0;--ak-eye:#161616;
--ak-amber-bg:#4a3510;--ak-amber:#f5c46b;--ak-green-bg:#173a22;--ak-green:#8fd9a2;--ak-red:#f2a19b;color-scheme:dark}
@media (prefers-color-scheme:dark){:root:not([data-theme]){--ak-bg:#1e1e1d;--ak-ink:#ececeb;--ak-muted:#a3a39e;--ak-line:#3a3a38;--ak-accent:#8eabf0;--ak-eye:#161616;
--ak-amber-bg:#4a3510;--ak-amber:#f5c46b;--ak-green-bg:#173a22;--ak-green:#8fd9a2;--ak-red:#f2a19b;color-scheme:dark}}
*{box-sizing:border-box;margin:0}
html,body{overflow:hidden;background:transparent}
body{font:13px/18px var(--font-sans,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:var(--color-text-primary,var(--ak-ink))}
.card{max-height:180px;overflow:hidden;padding:10px 12px;background:var(--color-background-primary,var(--ak-bg));
border:1px solid var(--color-border-primary,var(--ak-line));border-radius:var(--border-radius-md,10px)}
.row{display:flex;align-items:center;gap:8px;min-width:0}
.logo{width:18px;height:18px;flex:none}.logo .b{fill:var(--ak-ink)}.logo .s{stroke:var(--ak-ink)}.logo .a{fill:var(--ak-accent)}.logo .e{fill:var(--ak-eye)}
.brand{font-weight:600}
.row.after{margin-top:6px}
.title{font-weight:600;font-size:14px;flex:1;min-width:0}
.badge{flex:none;font-size:11px;line-height:16px;padding:1px 8px;border-radius:999px;font-weight:600}
.badge.change{background:var(--ak-amber-bg);color:var(--ak-amber)}.badge.read{background:var(--ak-green-bg);color:var(--ak-green)}
.title,.does,.meta,.summary,.audit{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.does,.meta,.audit{color:var(--color-text-secondary,var(--ak-muted))}
.meta code{font:12px var(--font-mono,ui-monospace,Menlo,monospace);color:var(--color-text-primary,var(--ak-ink))}
.meta a{color:var(--ak-accent);text-decoration:none;margin-left:6px}.meta a:hover{text-decoration:underline}
.summary{margin-top:6px;padding-top:6px;border-top:1px solid var(--color-border-primary,var(--ak-line))}
.summary.error{color:var(--ak-red)}
.audit{font-size:12px}
[hidden]{display:none!important}
body.hold .card{max-height:none}body.hold .after{display:none}
#hold-badge{margin-left:auto}.badge.error{border:1px solid currentColor;color:var(--ak-red)}
#hold-title{margin-top:8px;font-weight:600;font-size:14px;outline:none;overflow-wrap:anywhere}
#hold-why,#hold-note{white-space:pre-line;overflow-wrap:anywhere;color:var(--color-text-secondary,var(--ak-muted))}#hold-note{margin-top:8px;color:var(--ak-red)}
#hold-packages{list-style:none;margin-top:10px;padding:0;max-height:260px;overflow-y:auto}
#hold-packages li{display:flex;flex-wrap:wrap;gap:2px 10px;padding:7px 0;border-top:1px solid var(--color-border-primary,var(--ak-line))}
#hold-packages code{font:13px var(--font-mono,ui-monospace,Menlo,monospace);overflow-wrap:anywhere}#hold-packages span{color:var(--color-text-secondary,var(--ak-muted))}
#hold-buttons{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
#hold-buttons button{min-height:32px;padding:0 13px;border-radius:8px;border:1px solid var(--color-border-primary,var(--ak-line));background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}
#hold-buttons #approve{background:var(--ak-accent);border-color:var(--ak-accent);color:var(--ak-eye)}
#hold-buttons button:disabled{opacity:.55;cursor:default}
#hold-buttons button:focus-visible,#hold-packages:focus-visible{outline:2px solid var(--ak-accent);outline-offset:2px}
body:not(.ready) .after{visibility:hidden}
body.team .card{max-height:none}
#team{margin-top:6px;padding-top:6px;border-top:1px solid var(--color-border-primary,var(--ak-line));overflow-wrap:anywhere}
#team-sum{font-weight:600}
#team-meta,#team small,#team .runs,#team time,#team .is-quiet,#team .is-ended{color:var(--color-text-secondary,var(--ak-muted))}
#team .is-done{color:var(--ak-green)}#team .is-waiting{color:var(--ak-amber)}#team .is-failed{color:var(--ak-red)}
#team ul{list-style:none;padding:0;overflow-y:auto}
#team-rows{margin-top:6px;max-height:480px}#team-hands{margin-top:4px;max-height:260px}
#team-rows li{display:grid;grid-template-columns:118px minmax(0,1fr) auto;gap:0 10px;padding:4px 0;border-top:1px solid var(--color-border-primary,var(--ak-line))}
#team b{font-weight:600;grid-row:1/span 2}#team .runs{grid-column:3;white-space:nowrap}
#team small{grid-column:2/-1}#team small,#team .runs,#team-hands{font-size:12px}
#team-more{padding-top:6px;border-top:1px solid var(--color-border-primary,var(--ak-line))}
#team-count{width:fit-content;color:var(--ak-accent);font-weight:600;cursor:pointer}
#team-hands li{display:flex;flex-wrap:wrap;gap:0 8px;padding:2px 0}#team-hands time{flex:none;min-width:38px}#team-hands span{flex:1 1 140px;min-width:0}
#team-count:focus-visible,#team ul:focus-visible{outline:2px solid var(--ak-accent);outline-offset:2px;border-radius:4px}
body.team .audit{margin-top:8px}
@media(max-width:360px){#team-rows li{grid-template-columns:minmax(0,1fr) auto}#team-rows b,#team small{grid-column:1/-1}#team-rows b{grid-row:auto}#team .runs{grid-column:2}}
`;

/** The card: one self-contained page (no address it loads, no external resource). */
export const CARD_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AgentKube.app</title>
<style>${STYLE}</style></head>
<body><div class="card">
<div class="row">${LOGO_MARK_SVG}<span class="brand">AgentKube.app</span><span class="badge" id="hold-badge" hidden></span></div>
<div class="row after"><span class="title" id="title"></span><span class="badge" id="badge"></span></div>
<div class="does after" id="does"></div>
<div class="meta after">Same as <code id="aka"></code><a id="docs" href="#">Docs</a></div>
<div class="summary after" id="summary"></div>
<div class="after" id="team" hidden><div id="team-sum"></div><div id="team-meta"></div><ul id="team-rows"></ul>
<details id="team-more"><summary id="team-count"></summary><ul id="team-hands"></ul></details></div>
<div class="audit after" id="audit"></div>
<div id="hold" hidden><div id="hold-title" tabindex="-1"></div><div id="hold-why"></div><ul id="hold-packages" tabindex="0"></ul>
<div id="hold-note" role="alert" hidden></div><div id="hold-buttons"><button type="button" id="approve"></button><button type="button" id="changes"></button></div></div>
</div>
<script>${SCRIPT}</script>
</body></html>
`;
