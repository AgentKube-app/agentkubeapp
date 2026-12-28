// max_file_mb: the largest file a command tool takes or makes, in its own file.
import { describe, expect, it } from 'vitest';
import { parseToolFile, serializeToolFile } from '../src/toolfile.js';

const file = (line: string, kind = 'kind: command') => `---\nname: film\ndescription: Makes a film\n${kind}\n${line}\n---\n\n\`\`\`sh\necho ok\n\`\`\`\n`;
describe('max_file_mb', () => {
  it('is read, and kept when the file is written again', () => {
    const { tool } = parseToolFile(file('max_file_mb: 100'), 'film');
    expect(tool?.maxFileMb).toBe(100);
    expect(parseToolFile(serializeToolFile(tool!), 'film').tool?.maxFileMb).toBe(100);
    expect(serializeToolFile(parseToolFile(file(''), 'film').tool!)).not.toContain('max_file_mb');
  });
  it('is a whole number of MB from 1 to 200, on command tools only', () => {
    for (const v of ['0', '201', '1.5', 'big']) expect(parseToolFile(file(`max_file_mb: ${v}`), 'film').diagnostics.some((d) => d.level === 'error' && /max_file_mb/.test(d.message)), v).toBe(true);
    expect(parseToolFile('---\nname: q\ndescription: d\nkind: sql\nmax_file_mb: 20\n---\n\n```sql\nselect 1\n```\n', 'q').diagnostics.some((d) => /command tools only/.test(d.message))).toBe(true);
  });
});
