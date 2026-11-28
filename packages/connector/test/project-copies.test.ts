// A project's own copy of a tool runs on the connector (wire 2): the bundle carries projects/<slug>/tools/<name>/<file>,
// tools.run names the project in `toolProject`, and a copy this gateway does not have is refused, never run as the
// organization's. Also: the tool's helper files staged under the work folder's .tmp take the conversation folder's group
// (tools), so the sandbox user can read them also in a sandbox that is already open (sealed and weak).
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, promises as fs, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectCopyMissing, Runner } from '../src/runner.js';
import { isShippableToolPath, isOrgToolPath, projectToolPath, WIRE_VERSION, PROJECT_COPIES_WIRE } from '../src/wire.js';

let dir: string;
beforeEach(() => { dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'akc-copies-'))); });

const TOOL = (name: string, cmd: string) => `---\nname: ${name}\ndescription: ${name}\nkind: command\n---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;
const BUNDLE = [
  { path: 'tools/report/TOOL.md', content: TOOL('report', 'sh "$AGENTKUBEAPP_TOOL_DIR/run.sh"') },
  { path: 'tools/report/run.sh', content: 'printf org' },
  { path: 'tools/own-report/TOOL.md', content: TOOL('own-report', 'printf mine') },
  { path: 'projects/bravo/tools/report/TOOL.md', content: TOOL('report', 'sh "$AGENTKUBEAPP_TOOL_DIR/run.sh"') },
  { path: 'projects/bravo/tools/report/run.sh', content: 'printf "bravo edition"' },
];

describe('Wire 2 and project copies in the bundle', () => {
  it('the wire version is 2; project copy paths are shippable, but not for a wire 1 connector', () => {
    expect(WIRE_VERSION).toBe(2);
    expect(PROJECT_COPIES_WIRE).toBe(2);
    expect(projectToolPath('projects/bravo/tools/report/run.sh')).toEqual({ project: 'bravo', name: 'report', file: 'run.sh' });
    expect(isShippableToolPath('projects/bravo/tools/report/TOOL.md')).toBe(true);
    expect(isOrgToolPath('projects/bravo/tools/report/TOOL.md')).toBe(false);
    for (const p of ['projects/bravo/report/TOOL.md', 'projects/../tools/x/TOOL.md', 'projects/Bravo/tools/x/TOOL.md', 'projects/bravo/tools/x/.env', 'projects/bravo/tools/x/y/z.md', 'projects/bravo/agents/a.md']) expect(isShippableToolPath(p), p).toBe(false);
  });

  it('tools.run with toolProject runs that project\'s copy (its own helper files); without it the organization\'s', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: BUNDLE });
    // the copy is not a tool of its own on the list (the organization's name is)
    expect(r.list().map((t) => t.name)).toEqual(['own-report', 'report']);
    expect((await r.handle('tools.run', { name: 'report', args: {}, session: 's1', toolProject: 'bravo' }) as { result: string }).result).toBe('bravo edition');
    expect((await r.handle('tools.run', { name: 'report', args: {}, session: 's1' }) as { result: string }).result).toBe('org');
  });

  it('a copy this gateway does not have is refused, never run as the organization\'s; a project-only tool is unaffected', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: BUNDLE });
    await expect(r.handle('tools.run', { name: 'report', args: {}, session: 's1', toolProject: 'charlie' })).rejects.toThrow(projectCopyMissing('report', 'charlie'));
    await expect(r.handle('tools.run', { name: 'report', args: {}, session: 's1', toolProject: '../x' })).rejects.toThrow(/project slug/);
    expect((await r.handle('tools.run', { name: 'own-report', args: {}, session: 's1' }) as { result: string }).result).toBe('mine');
    // a new bundle without the copy drops it
    await r.install({ version: 'v2', files: BUNDLE.filter((f) => !f.path.startsWith('projects/')) });
    await expect(r.handle('tools.run', { name: 'report', args: {}, session: 's1', toolProject: 'bravo' })).rejects.toThrow(projectCopyMissing('report', 'bravo'));
  });
});

describe.skipIf(process.getuid?.() !== 0)('Staged helper files take the conversation folder\'s group', () => {
  it('the helper folder keeps setgid and its files the folder\'s group, not the installed file\'s', async () => {
    const r = new Runner({ dataDir: dir, env: {} });
    await r.install({ version: 'v1', files: [
      { path: 'tools/look/TOOL.md', content: TOOL('look', 'stat -c "%g %a" "$AGENTKUBEAPP_TOOL_DIR" "$AGENTKUBEAPP_TOOL_DIR/build.py" | tr "\\n" " "') },
      { path: 'tools/look/build.py', content: 'print(1)' },
    ] });
    // as in a sandbox already open: the conversation's folder is group "tools" (here 4321) and setgid, runs share it
    r.sessions.shared = true;
    const work = await r.sessions.workDir('s1', undefined);
    for (const d of [path.dirname(work), work]) { await fs.chown(d, 0, 4321); await fs.chmod(d, 0o2770); }
    const out = (await r.handle('tools.run', { name: 'look', args: {}, session: 's1' }) as { result: string }).result.trim();
    expect(out).toBe('4321 2770 4321 770');
  });
});
