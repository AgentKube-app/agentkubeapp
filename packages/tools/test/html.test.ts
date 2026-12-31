import { describe, expect, it } from 'vitest';
import { decodeEntities, htmlToText } from '../src/html.js';

describe('htmlToText: the title and the comments', () => {
  it('reads the first title that ends', () => {
    expect(htmlToText('<TITLE lang="en"> A &amp;\n B </Title><title>C</title>').title).toBe('A & B');
    expect(htmlToText('<title').title).toBeUndefined();
    expect(htmlToText('<title>A').title).toBeUndefined();
  });
  it('leaves out comments; one that never ends stays', () => {
    expect(htmlToText('a<!-- x --><!---->b').text).toBe('ab');
    expect(htmlToText('a<!-->b-->c').text).toBe('ac');
    expect(htmlToText('a<!-- b').text).toBe('a<!-- b');
  });
});

/** The links and the text as the regular expressions that were replaced gave them (slow on a page made for it). */
function byPattern(html: string): { text: string; links: string[] } {
  const strip = (t: string) => t.replace(/<[^>]+>/g, ' ');
  const links = [...html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()).filter((h) => h && !/^(javascript:|mailto:|tel:|#)/i.test(h));
  let s = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of ['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'head', 'iframe', 'form']) s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), ' ');
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, level: string, inner: string) => `\n\n${'#'.repeat(Number(level))} ${strip(inner).replace(/\s+/g, ' ').trim()}\n\n`);
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\/?(p|div|section|article|main|aside|header|ul|ol|li|table|tr|td|th|thead|tbody|blockquote|pre|br|hr|dl|dt|dd|figure|figcaption|address|summary|details)\b[^>]*>/gi, '\n');
  s = decodeEntities(strip(s));
  return { text: s.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(), links };
}

/** Every text of up to `max` of the `parts`. */
function* texts(parts: string[], max: number, s = ''): Generator<string> {
  yield s;
  if (max > 0) for (const p of parts) yield* texts(parts, max - 1, s + p);
}

describe('htmlToText: same results as the regular expressions', () => {
  it.each<[string, string[], number]>([
    ['tags', ['<', '>', '<p', '</P>', '<li ', 'a', ' '], 5],
    ['elements that are left out', ['<script', '<Style>', '</script', '</style >', '<', '>', 'a'], 5],
    ['headings', ['<h1', '<h2>', '</h1', '</H2 >', '<', '>', 'a'], 5],
    ['links', ['<a', ' href', '=', '"', "'", '>', 'b'], 6],
  ])('%s', (_name, parts, max) => {
    for (const s of texts(parts, max)) {
      const { text, links } = htmlToText(s);
      const old = byPattern(s);
      if (text !== old.text || links.join('\n') !== old.links.join('\n')) expect({ text, links }, JSON.stringify(s)).toEqual(old);
    }
  });
});

describe('htmlToText: a page made to be slow', () => {
  const page = (part: string, length = 200_000) => part.repeat(Math.ceil(length / part.length));
  it.each<[string, string]>([
    ['<', page('<')],
    ['<a', page('<a ')],
    ['<a … href', page('<a href ')],
    ['<li', page('<li ')],
    ['<p', page('<p ')],
    ['<script', page('<script ')],
    ['<script> that never closes', page('<script>', 2_000_000)],
    ['<h1', page('<h1 ')],
    ['<h1> that never closes', page('<h1>', 400_000)],
    ['a heading of <', `<h1>${page('<')}</h1>`],
  ])('%s', (_name, html) => {
    const from = performance.now();
    htmlToText(html);
    expect(performance.now() - from).toBeLessThan(2_000); // the regular expressions took 6 s or more
  });
});
