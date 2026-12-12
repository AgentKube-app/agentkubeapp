import { describe, expect, it } from 'vitest';
import { skillSearch, type SkillFound } from '../src/http/index.js';

const skill = (name: string, title: string, description: string): SkillFound =>
  ({ name, title, path: `skills/${name}`, description, files: 1, bytes: 10, size: '10 B' });

const items: SkillFound[] = [
  skill('pdf', 'PDF tools', 'Read and fill forms'),
  skill('docx', 'Word documents', 'Edit reports'),
  skill('charts', 'Charts', 'Draw a PDF-ready chart'),
];
const names = (list: SkillFound[]) => list.map((s) => s.name);

describe('skillSearch: the one search over a browse answer', () => {
  it('matches the folder name', () => {
    expect(names(skillSearch(items, 'docx'))).toEqual(['docx']);
  });
  it('matches the SKILL.md title', () => {
    expect(names(skillSearch(items, 'word documents'))).toEqual(['docx']);
  });
  it('matches the description', () => {
    expect(names(skillSearch(items, 'fill forms'))).toEqual(['pdf']);
  });
  it('ignores case, over every field, keeping the order', () => {
    expect(names(skillSearch(items, 'PdF'))).toEqual(['pdf', 'charts']);
  });
  it('trims the query', () => {
    expect(names(skillSearch(items, '  reports  '))).toEqual(['docx']);
  });
  it('keeps every item for an empty, blank or absent query', () => {
    expect(names(skillSearch(items, ''))).toEqual(['pdf', 'docx', 'charts']);
    expect(names(skillSearch(items, '   '))).toEqual(['pdf', 'docx', 'charts']);
    expect(names(skillSearch(items, undefined))).toEqual(['pdf', 'docx', 'charts']);
  });
  it('answers no items when nothing matches', () => {
    expect(skillSearch(items, 'spreadsheet')).toEqual([]);
  });
  it('answers [] for undefined items', () => {
    expect(skillSearch(undefined, 'pdf')).toEqual([]);
    expect(skillSearch(undefined, '')).toEqual([]);
  });
  it('returns a new list, never the one passed', () => {
    const out = skillSearch(items, '');
    expect(out).not.toBe(items);
    out.pop();
    expect(items).toHaveLength(3);
  });
});
