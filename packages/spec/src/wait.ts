// automatic follow-ups while a customer waits for a team. How long the agent waits before each follow-up, set on the
// agent's hand-off (a step's `- wait:` row or `builder.handoff.wait` in the frontmatter) or on the team (teams.yaml `wait:`).
//
//   agent file, a step:      - wait: 30s - 2m          (first wait - second wait; `then` or a comma also separate them)
//                            - wait: off
//   agent file, frontmatter: builder: { handoff: { team: billing, wait: 60s - 180s } }   (or { first: 60s, second: 3m }, or off)
//   teams.yaml, a team:      wait: { first: 60s, second: 180s, messages: { first: "...", second: "..." } }   (or off)
//
// The agent's step beats the agent's frontmatter, which beats the team, which beats the default (60 s, then 180 s more).
// `off` at any level turns the follow-ups off.

/** Seconds and texts one level sets; absent fields fall through to the next level. */
export interface WaitSetting {
  off?: true;
  /** Seconds after the customer's unanswered message before the first follow-up. */
  first?: number;
  /** Seconds after the first follow-up before the second. */
  second?: number;
  /** teams.yaml only: the follow-up texts. `{team}` is the team's display name; `{back}` when the team is back (hours). */
  messages?: { first?: string; second?: string; contact?: string };
}

export interface ResolvedWait {
  off: boolean;
  first: number;
  second: number;
  messages: { first: string; second: string; contact: string };
}

export const DEFAULT_WAIT = { first: 60, second: 180 } as const;
export const MIN_WAIT_SECONDS = 5;
export const MAX_WAIT_SECONDS = 86_400;
export const MAX_WAIT_MESSAGE = 500;
export const DEFAULT_WAIT_MESSAGES = {
  first: "Thanks for waiting. I'm still getting someone to help you.",
  second: 'Someone from {team} will reach out to you as soon as possible.',
  contact: 'Could you leave an email or phone number so they can reach you?',
} as const;

const OFF = /^(off|none|no|false|disabled?)$/i;

/** "60", 60, "60s", "3m", "1.5 minutes", "1h" → seconds; null when it is not a duration. */
export function waitSeconds(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const u = (m[2] ?? 's').toLowerCase();
  return Math.round(u.startsWith('h') ? n * 3600 : u.startsWith('m') ? n * 60 : n);
}

function checkSeconds(v: unknown, label: string, errors: string[]): number | undefined {
  const s = waitSeconds(v);
  if (s === null) { errors.push(`${label} must be a duration such as 60s, 3m or 1h, not ${JSON.stringify(v)}`); return undefined; }
  if (s < MIN_WAIT_SECONDS || s > MAX_WAIT_SECONDS) { errors.push(`${label} must be between ${MIN_WAIT_SECONDS}s and 24h, not ${JSON.stringify(v)}`); return undefined; }
  return s;
}

/** A wait value from any level: off, "60s - 180s" (also "60s then 3m", "60s, 3m", one value for the first only),
 *  [60, 180], or { first, second, messages } (messages only where `messages` is allowed: teams.yaml).
 *  Bad parts are reported and left out, so the next level or the default applies. */
export function parseWait(raw: unknown, opts: { messages?: boolean } = {}): { wait?: WaitSetting; errors: string[] } {
  const errors: string[] = [];
  if (raw === undefined || raw === null) return { errors };
  if (raw === false || (typeof raw === 'string' && OFF.test(raw.trim()))) return { wait: { off: true }, errors };
  const out: WaitSetting = {};
  let parts: unknown[] | null = null;
  if (typeof raw === 'number') parts = [raw];
  else if (typeof raw === 'string') parts = raw.split(/\s*(?:,|\bthen\b|\band\b|-|–|—|\/)\s*/i).filter((x) => x.trim());
  else if (Array.isArray(raw)) parts = raw;
  if (parts) {
    if (!parts.length || parts.length > 2) { errors.push(`wait takes one or two durations ("60s - 180s") or off, not ${JSON.stringify(raw)}`); return { errors }; }
    const f = checkSeconds(parts[0], 'the first wait', errors); if (f !== undefined) out.first = f;
    if (parts.length > 1) { const s = checkSeconds(parts[1], 'the second wait', errors); if (s !== undefined) out.second = s; }
    return { ...(out.first !== undefined || out.second !== undefined ? { wait: out } : {}), errors };
  }
  if (typeof raw !== 'object') { errors.push(`wait must be off, "60s - 180s" or { first, second }, not ${JSON.stringify(raw)}`); return { errors }; }
  const o = raw as Record<string, unknown>;
  if (o.off === true) return { wait: { off: true }, errors };
  if (o.first !== undefined) { const f = checkSeconds(o.first, 'wait.first', errors); if (f !== undefined) out.first = f; }
  if (o.second !== undefined) { const s = checkSeconds(o.second, 'wait.second', errors); if (s !== undefined) out.second = s; }
  const allowed = ['first', 'second', 'off', ...(opts.messages ? ['messages'] : [])];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(k === 'messages' ? 'wait.messages are set on the team in teams.yaml' : `wait: unknown key "${k}"`);
  if (opts.messages && o.messages !== undefined) {
    if (!o.messages || typeof o.messages !== 'object' || Array.isArray(o.messages)) errors.push('wait.messages must be a mapping of first, second and contact texts');
    else {
      const msgs: NonNullable<WaitSetting['messages']> = {};
      for (const [k, v] of Object.entries(o.messages as Record<string, unknown>)) {
        if (k !== 'first' && k !== 'second' && k !== 'contact') { errors.push(`wait.messages: unknown key "${k}" (first, second or contact)`); continue; }
        if (typeof v !== 'string' || !v.trim()) { errors.push(`wait.messages.${k} must be a text`); continue; }
        if (v.trim().length > MAX_WAIT_MESSAGE) { errors.push(`wait.messages.${k} is longer than ${MAX_WAIT_MESSAGE} characters`); continue; }
        msgs[k] = v.trim();
      }
      if (Object.keys(msgs).length) out.messages = msgs;
    }
  }
  return { ...(Object.keys(out).length ? { wait: out } : {}), errors };
}

/** The waits that apply, levels in order of precedence (the step's, the agent's, the team's): the first level that sets a
 *  value wins, then the defaults. Off at any level turns the follow-ups off. */
export function resolveWait(levels: Array<WaitSetting | undefined>): ResolvedWait {
  const set = levels.filter((x): x is WaitSetting => !!x);
  const pick = <K extends 'first' | 'second'>(k: K): number => set.find((x) => x[k] !== undefined)?.[k] ?? DEFAULT_WAIT[k];
  const msg = (k: 'first' | 'second' | 'contact'): string => set.find((x) => x.messages?.[k])?.messages?.[k] ?? DEFAULT_WAIT_MESSAGES[k];
  return { off: set.some((x) => x.off), first: pick('first'), second: pick('second'), messages: { first: msg('first'), second: msg('second'), contact: msg('contact') } };
}

/** "60s - 180s" or "off", as a step row or the frontmatter writes it. */
export function waitToString(w: WaitSetting): string {
  if (w.off) return 'off';
  const s = (n: number) => (n % 3600 === 0 ? `${n / 3600}h` : n % 60 === 0 && n >= 60 ? `${n / 60}m` : `${n}s`);
  return [w.first !== undefined ? s(w.first) : s(DEFAULT_WAIT.first), ...(w.second !== undefined ? [s(w.second)] : [])].join(' - ');
}
