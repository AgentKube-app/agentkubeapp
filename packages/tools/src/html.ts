// HTML to readable text: visible text with headings as markdown lines, the title and the links. Shared by the knowledge
// crawler, the research agents' web_fetch, http tools that return a web page (hosted and connector, A3) and read_page.
// Plain string work with no imports, so the connector bundle may carry it.

const DROP_TAGS = ['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'head', 'iframe', 'form'];
const BLOCK_TAGS = ['p', 'div', 'section', 'article', 'main', 'aside', 'header', 'ul', 'ol', 'li', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'blockquote', 'pre', 'br', 'hr', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'address', 'summary', 'details'];
const DROPPED = DROP_TAGS.map((tag) => ({ open: new RegExp(`<${tag}\\b`, 'gi'), close: new RegExp(`<\\/${tag}\\s*>`, 'gi') }));
const BLOCK = new RegExp(`<\\/?(?:${BLOCK_TAGS.join('|')})\\b`, 'gi');

/** Visible text with headings kept as markdown lines, plus the page title and its links (absolute when `base` is given). */
export function htmlToText(html: string, base?: string): { title?: string; text: string; links: string[] } {
  const titleText = titleOf(html);
  const title = titleText !== undefined ? decodeEntities(titleText).replace(/\s+/g, ' ').trim() || undefined : undefined;
  const links: string[] = [];
  for (const value of hrefsOf(html)) {
    const href = value.trim();
    if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) continue;
    try { links.push(base ? new URL(href, base).toString() : href); } catch { /* skip bad href */ }
  }
  let s = withoutComments(html);
  for (const { open, close } of DROPPED) s = withoutElements(s, open, close);
  s = withHeadings(s);
  s = replaceTags(s, /<li\b/gi, '\n- ');
  s = replaceTags(s, BLOCK, '\n');
  s = stripTags(s);
  s = decodeEntities(s);
  s = s.replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text: s, links };
}

/** What is between the first <title …> and the </title> after it. Read once from start to end, as withoutComments: a page
 *  can be written to make a regular expression try every start. */
function titleOf(html: string): string | undefined {
  const open = html.search(/<title/i);
  const from = open < 0 ? 0 : html.indexOf('>', open) + 1;
  if (!from) return undefined;
  const rest = html.slice(from);
  const end = rest.search(/<\/title>/i);
  return end < 0 ? undefined : rest.slice(0, end);
}

/** The page without its <!-- … --> comments; one that never ends stays. */
function withoutComments(html: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = html.indexOf('<!--', at);
    const end = open < 0 ? -1 : html.indexOf('-->', open + 4);
    if (end < 0) return out + html.slice(at);
    out += html.slice(at, open);
    at = end + 3;
  }
}

/** Every tag that `open` starts, up to its `>`, as `put`: `s.replace(/open[^>]*>/g, put)`. A tag without a `>` after it
 *  ends the search: none of the later ones has one either. */
function replaceTags(s: string, open: RegExp, put: string): string {
  let out = '';
  let at = 0;
  open.lastIndex = 0;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const end = s.indexOf('>', open.lastIndex) + 1;
    if (!end) break;
    out += s.slice(at, m.index) + put;
    at = open.lastIndex = end;
  }
  return out + s.slice(at);
}

function stripTags(s: string): string { return replaceTags(s, /<[^>]/g, ' '); }

/** Each element from its `open` tag to the first `close` after it, as a space. One that never closes stays, and so do the
 *  later ones: they have no close either. */
function withoutElements(s: string, open: RegExp, close: RegExp): string {
  let out = '';
  let at = 0;
  open.lastIndex = 0;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    close.lastIndex = s.indexOf('>', open.lastIndex) + 1;
    if (!close.lastIndex || !close.test(s)) break;
    out += `${s.slice(at, m.index)} `;
    at = open.lastIndex = close.lastIndex;
  }
  return out + s.slice(at);
}

/** Each <h1> … </h1> (to <h6>) as a markdown line. A level with no close left is not looked for again. */
function withHeadings(s: string): string {
  let out = '';
  let at = 0;
  const open = /<h([1-6])\b/gi;
  const unclosed = new Set<string>();
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const level = m[1];
    if (unclosed.has(level)) continue;
    const from = s.indexOf('>', open.lastIndex) + 1;
    if (!from) break;
    const close = new RegExp(`<\\/h${level}\\s*>`, 'gi');
    close.lastIndex = from;
    const end = close.exec(s);
    if (!end) { unclosed.add(level); continue; }
    out += `${s.slice(at, m.index)}\n\n${'#'.repeat(Number(level))} ${stripTags(s.slice(from, end.index)).replace(/\s+/g, ' ').trim()}\n\n`;
    at = open.lastIndex = close.lastIndex;
  }
  return out + s.slice(at);
}

/** The href of each <a …>: `/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi`. The next href and the next `>` are
 *  kept from one <a to the next, so each is looked for once. */
function hrefsOf(html: string): string[] {
  const out: string[] = [];
  const open = /<a\b/gi;
  const attr = /\bhref\s*=\s*(?=[^\s>])/gi;
  const valueEnd = /[\s>]/g;
  let href = attr.exec(html);
  let tagEnd = -1;
  while (href && open.test(html)) {
    const from = open.lastIndex;
    while (href && href.index < from) href = attr.exec(html);
    if (!href) break;
    if (tagEnd < from) { tagEnd = html.indexOf('>', from); if (tagEnd < 0) tagEnd = html.length; }
    if (href.index > tagEnd) continue;
    const at = href.index + href[0].length;
    const quoteEnd = html[at] === '"' || html[at] === "'" ? html.indexOf(html[at], at + 1) : -1;
    valueEnd.lastIndex = at;
    const end = quoteEnd < 0 ? valueEnd.exec(html)?.index ?? html.length : quoteEnd;
    out.push(html.slice(quoteEnd < 0 ? at : at + 1, end));
    open.lastIndex = quoteEnd < 0 ? end : end + 1;
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}
