// The words file's models-gateway section (W1): the spec constants that now read it keep their words, and each surface
// reads its own wording (the console's and the CLI's, byte for byte as before).
import { describe, expect, it } from 'vitest';
import { CARD_STATE_WORDS, MODEL_ROLE_LABELS, SERVICE_STATE_LABEL, WORD_SECTIONS, updateText, words } from '../src/index.js';

describe('models-gateway words', () => {
  it('keeps the spec constants that read them unchanged', () => {
    expect(CARD_STATE_WORDS).toEqual({ connected: 'connected', checking: 'checking…', unreachable: 'not reachable', rejected: 'key rejected', 'no-key': 'no key' });
    expect(MODEL_ROLE_LABELS).toEqual({ default: 'Default model', builder: 'Builder model', embedding: 'Embedding model' });
    expect(SERVICE_STATE_LABEL).toEqual({ active: 'Active', unavailable: 'Unavailable', setup: 'Not set up' });
    expect(updateText(null, '1.0.0')).toBe('this runtime does not report a version');
    expect(updateText('0.1.0', '0.2.0')).toBe('0.2.0 available');
    expect(updateText('0.2.0', '0.2.0')).toBe('up to date · 0.2.0');
  });

  it('gives the console and the CLI each its own wording', () => {
    expect(words('models.state.connected', 'console')).toBe('Connected');
    expect(words('models.state.connected', 'cli')).toBe('connected');
    expect(words('models.role.builder', 'cli')).toBe('Builder');
    expect(words('mcp.none', 'console')).toBe('No servers yet.');
    expect(words('mcp.none', 'sdk')).toBe('No MCP servers yet.');
    expect(words('gateway.nonePaired', 'console')).toBe('No gateway paired yet');
    expect(words('gateway.nonePaired', 'cli')).toBe('No gateway paired yet.');
    expect(words('gateway.latestAvailable', 'console', { latest: '1.2.0' })).toBe('1.2.0 available');
    expect(words('gateway.latestAvailable', 'cli', { latest: '1.2.0' })).toBe('Gateway 1.2.0 is available.');
    expect(words('time.never', 'cli')).toBe('–');
    expect(words('packages.removeQuestion', 'console', { what: 'left-pad' })).toBe('Remove left-pad? The next run that needs it installs it again.');
    expect(words('packages.removeQuestion', 'cli', { what: 'left-pad' })).toBe('Remove left-pad? the next run that needs it installs it again.');
    expect(words('engine.orchestrationCost', 'sdk', { n: 3 })).toBe('Cost scales with workers: 3 workers on your default model use about 3 times the tokens of one turn. Set the limits in runtime.yaml.');
  });

  it('keeps every new key in the models-gateway section', () => {
    const keys = Object.keys(WORD_SECTIONS['models-gateway']);
    for (const prefix of ['models.', 'gateway.', 'packages.', 'time.', 'tools.', 'skills.', 'mcp.', 'engine.', 'health.']) expect(keys.some((k) => k.startsWith(prefix))).toBe(true);
  });
});
