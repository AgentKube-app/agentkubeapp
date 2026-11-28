// HTML to readable text: visible text with headings as markdown lines, the title and the links. Shared by the knowledge
// crawler, the research agents' web_fetch, http tools that return a web page (hosted and connector, A3) and read_page.
// Plain string work with no imports, so the connector bundle may carry it.

const DROP_TAGS = ['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'head', 'iframe', 'form'];
const BLOCK_TAGS = ['p', 'div', 'section', 'article', 'main', 'aside', 'header', 'ul', 'ol', 'li', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'blockquote', 'pre', 'br', 'hr', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'address', 'summary', 'details'];

/** Visible text with headings kept as markdown lines, plus the page title and its links (absolute when `base` is given). */
export function htmlToText(html: string, base?: string): { title?: string; text: string; links: string[] } {
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decodeEntities(titleM[1]).replace(/\s+/g, ' ').trim() || undefined : undefined;
  const links: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) continue;
    try { links.push(base ? new URL(href, base).toString() : href); } catch { /* skip bad href */ }
  }
  let s = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of DROP_TAGS) s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), ' ');
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, lvl: string, inner: string) => `\n\n${'#'.repeat(Number(lvl))} ${stripTags(inner).replace(/\s+/g, ' ').trim()}\n\n`);
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(new RegExp(`<\\/?(${BLOCK_TAGS.join('|')})\\b[^>]*>`, 'gi'), '\n');
  s = stripTags(s);
  s = decodeEntities(s);
  s = s.replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text: s, links };
}

function stripTags(s: string): string { return s.replace(/<[^>]+>/g, ' '); }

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
