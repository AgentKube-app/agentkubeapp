// D3: the connector reports its image flavour and the commands on its PATH.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectCapabilities } from '../src/capabilities.js';

describe('capabilities', () => {
  it('finds the listed commands on PATH and reads the flavour', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'caps-'));
    for (const c of ['python3', 'soffice', 'not-listed']) { writeFileSync(path.join(dir, c), '#!/bin/sh\n'); chmodSync(path.join(dir, c), 0o755); }
    const caps = detectCapabilities({ PATH: dir, AGENTKUBEAPP_FLAVOUR: 'standard' });
    expect(caps).toEqual({ flavour: 'standard', mcpSignIn: true, commands: ['python3', 'soffice'] });
    expect(detectCapabilities({ PATH: dir, AGENTKUBEAPP_FLAVOUR: 'weird' }).flavour).toBe('custom');
  });

  it('reports the gateway blocks when agentkube-block is on PATH (W4)', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'caps-'));
    for (const c of ['python3', 'agentkube-block']) { writeFileSync(path.join(dir, c), '#!/bin/sh\n'); chmodSync(path.join(dir, c), 0o755); }
    expect(detectCapabilities({ PATH: dir, AGENTKUBEAPP_FLAVOUR: 'standard' })).toEqual({ flavour: 'standard', mcpSignIn: true, commands: ['python3'], blocks: ['html-to-image', 'docs', 'zip', 'read-page'] });
  });
});
