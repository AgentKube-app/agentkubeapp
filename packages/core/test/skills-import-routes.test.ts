// Skills import: the SDK's three calls (core http routes) the console and the CLI both use: skillSources,
// skillBrowse, skillImport, each one request to the server's one capability, the body passed as given.
import { describe, expect, it } from 'vitest';
import { routes as R, type SkillImportRequest, type Transport } from '../src/http/index.js';

function recorder() {
  const sent: Array<{ method: string; url: string; body: unknown; opts: unknown }> = [];
  const t: Transport = { call: async <T>(method: string, url: string, body?: unknown, opts?: unknown) => { sent.push({ method, url, body, opts }); return { ok: true } as T; } } as Transport;
  return { t, sent };
}

describe('skills import routes (the one interface)', () => {
  it('skillSources: GET /api/skills/sources', async () => {
    const { t, sent } = recorder();
    await R.skillSources(t);
    expect(sent).toEqual([{ method: 'GET', url: '/api/skills/sources', body: undefined, opts: undefined }]);
  });

  it('skillBrowse: POST /api/skills/browse { url, kind? }', async () => {
    const { t, sent } = recorder();
    await R.skillBrowse(t, { url: 'https://github.com/anthropics/skills' });
    await R.skillBrowse(t, { url: 'https://github.com/agentkubeapp/skills', kind: 'tool' });
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([
      ['POST', '/api/skills/browse', { url: 'https://github.com/anthropics/skills' }],
      ['POST', '/api/skills/browse', { url: 'https://github.com/agentkubeapp/skills', kind: 'tool' }],
    ]);
  });

  it('skillImport: POST /api/skills/import with the dry run or the acceptance, exactly as given', async () => {
    const { t, sent } = recorder();
    const check: SkillImportRequest = { url: 'https://github.com/anthropics/skills/tree/main/skills/pdf', dryRun: true };
    const go: SkillImportRequest = { url: check.url, skill: 'skills/pdf', version: 'a1b2c3d', name: 'pdf', acceptResponsibility: true };
    await R.skillImport(t, check);
    await R.skillImport(t, go);
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([['POST', '/api/skills/import', check], ['POST', '/api/skills/import', go]]);
  });

  it('the existing skills and createSkill calls are unchanged', async () => {
    const { t, sent } = recorder();
    await R.skills(t, { view: true });
    await R.createSkill(t, { name: 'x', description: 'y' });
    expect(sent.map((s) => [s.method, s.url])).toEqual([['GET', '/api/skills?view=1'], ['POST', '/api/skills']]);
  });
});
