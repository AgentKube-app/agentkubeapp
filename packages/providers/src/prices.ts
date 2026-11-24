// Cost plan item 2: estimated dollars per model call, for the Context panel. Prices are US dollars per million tokens,
// checked on PRICES_AS_OF against Anthropic's model notes. A model not listed has no price: the panel shows tokens only.

export const PRICES_AS_OF = '2026-11-18';

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache write. */
  cacheWrite: number;
}

interface PriceRow { match: RegExp; base: ModelPrice; /** A second rate card above this many prompt tokens. */ long?: { over: number; price: ModelPrice } }

const ROWS: PriceRow[] = [
  { match: /claude-sonnet-5-5/, base: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  { match: /claude-opus-5-5/, base: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
  {
    match: /claude-haiku-5-5/,
    base: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    long: { over: 100_000, price: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } },
  },
];

/** The price for a model id (any provider prefix, e.g. `anthropic.claude-sonnet-5-5`), or undefined when not in the table. */
export function priceOf(model: string, promptTokens = 0): ModelPrice | undefined {
  const row = ROWS.find((r) => r.match.test(model));
  if (!row) return undefined;
  return row.long && promptTokens > row.long.over ? row.long.price : row.base;
}

export interface CallTokens {
  /** Input not read from or written to the cache. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

/** Estimated dollars for one call, and what it would have cost with no cache; undefined when the model has no price. */
export function callCost(model: string, t: CallTokens): { cost: number; noCache: number } | undefined {
  const p = priceOf(model, t.input + t.cacheRead + t.cacheWrite);
  if (!p) return undefined;
  const m = 1_000_000;
  const out = (t.output * p.output) / m;
  return {
    cost: (t.input * p.input + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / m + out,
    noCache: ((t.input + t.cacheRead + t.cacheWrite) * p.input) / m + out,
  };
}
