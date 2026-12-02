// `/context` (cli-look-and-feel.md §9.6): what the model sees, by section, and what the conversation cost so far.
import { NO_PRICE, costText, hitText, savedText, type ContextReport } from '@agentkubeapp/core';
import { padEnd, truncate, type Ui } from '../ui/index.js';

/** `1.7k` above 999 characters. */
export const chars = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);

/** What each section counts (the API's section names). */
const NOUNS: Record<string, [string, string]> = {
  Skills: ['skill', 'skills'], Tools: ['tool', 'tools'], 'Knowledge sources': ['source', 'sources'], 'Memory entries': ['entry', 'entries'],
  Transcript: ['message', 'messages'], Facts: ['fact', 'facts'], 'Action results': ['result', 'results'], Files: ['file', 'files'], 'Platform rules': ['rule', 'rules'],
};

export function contextLines(ui: Ui, r: ContextReport): string[] {
  const rows = r.sections
    .filter((s) => s.items > 0 || s.name === 'Transcript')
    .map((s) => {
      const noun = NOUNS[s.name];
      const what = noun ? `${s.items} ${s.items === 1 ? noun[0] : noun[1]}` : (s.detail ?? []).filter(Boolean).join(', ') || `${s.items} item${s.items === 1 ? '' : 's'}`;
      return { label: s.name, what: truncate(what, 40), size: `${chars(s.chars)} chars` };
    });
  const wl = Math.max(11, ...rows.map((x) => x.label.length)) + 2;
  const ww = Math.max(0, ...rows.map((x) => x.what.length)) + 2;
  const ws = Math.max(0, ...rows.map((x) => x.size.length));
  const out = rows.map((x) => `  ${padEnd(ui.grey(x.label), wl)}${x.what.padEnd(ww)}${x.size.padStart(ws)}`);
  const u = r.usage;
  const t = u?.totals;
  // capability 26: the cache hit % and what caching saved, as the console's Context popover; "no price" when no call
  // is priced (spec's words, the server's numbers)
  const x = t ? { ...t, hitRate: u!.cacheHitRate || 0, saved: u!.saved ?? Math.max(0, (t.noCache ?? 0) - (t.cost ?? 0)), savedRate: u!.savedRate ?? ((t.noCache ?? 0) > 0 ? Math.max(0, (t.noCache ?? 0) - (t.cost ?? 0)) / (t.noCache ?? 0) : 0) } : null;
  const cost = t && t.calls && x
    // capability 12: the total is the server's (`totals.tokens`); a runtime from before it gets the same sum here
    ? `${t.calls} call${t.calls === 1 ? '' : 's'} · ${(t.tokens ?? t.input + t.cacheRead + t.cacheWrite + t.output).toLocaleString('en-US')} tokens (${t.cacheRead.toLocaleString('en-US')} cached) · ${costText(x)} · cache ${hitText(x)}${costText(x) === NO_PRICE ? '' : ` · saved ${savedText(x)}`}`
    : 'no model calls yet';
  out.push(`  ${padEnd(ui.grey('Cost so far'), wl)}${cost}`);
  return out;
}
