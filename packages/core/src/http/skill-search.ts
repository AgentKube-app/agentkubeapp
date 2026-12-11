// The one search over a browse answer's skills or tools: the console's box and `aka skills browse --search` both call it,
// so every surface finds the same items. Case-insensitive, by the folder name, the SKILL.md name and the description;
// an empty query keeps every item.
import type { SkillFound } from './types.js';

export function skillSearch(items: readonly SkillFound[] | undefined, query: string | undefined): SkillFound[] {
  const list = items ? [...items] : [];
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((s) => [s.name, s.title, s.description].some((v) => (v ?? '').toLowerCase().includes(q)));
}
