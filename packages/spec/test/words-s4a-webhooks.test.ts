// The words file's s4a-webhooks section (step 4A): Settings › Integrations › Webhooks and `aka webhooks` read the same
// questions and states, the CLI's words as they were.
import { describe, expect, it } from 'vitest';
import { WORD_SECTIONS, words } from '../src/index.js';

describe('s4a-webhooks words', () => {
  it('asks the CLI’s questions, byte for byte, on both surfaces', () => {
    for (const s of ['console', 'cli'] as const) {
      expect(words('webhooks.removeQuestion', s, { id: 'whe_1' })).toBe('Remove the webhook endpoint whe_1? It gets no more events; its waiting deliveries end.');
      expect(words('webhooks.rotateQuestion', s, { id: 'whe_1' })).toBe('Make a new secret for whe_1? The old one also signs for 24 hours.');
      expect(words('webhooks.rotateNowQuestion', s, { id: 'whe_1' })).toBe('Make a new secret for whe_1 and stop the old one now? Deliveries fail verification until your receiver has the new one.');
      expect(words('webhooks.previousSecret', s, { until: 'x' })).toBe('The previous secret also signs until x');
      expect(words('webhooks.state.enabled', s)).toBe('enabled');
      expect(words('webhooks.state.disabled', s)).toBe('disabled');
    }
  });

  it('keeps each surface’s own word for every event', () => {
    expect(words('webhooks.allEvents', 'console')).toBe('all events');
    expect(words('webhooks.allEvents', 'cli')).toBe('all');
  });

  it('says why a disabled endpoint is not tested and that a delivery’s endpoint is gone, on both surfaces', () => {
    for (const s of ['console', 'cli'] as const) {
      expect(words('webhooks.testDisabled', s)).toBe('endpoint is disabled; enable it first');
      expect(words('webhooks.endpointRemoved', s)).toBe('Endpoint removed');
    }
  });

  it('is its own section', () => {
    expect(Object.keys(WORD_SECTIONS['s4a-webhooks'])).toContain('webhooks.add');
    expect(Object.keys(WORD_SECTIONS['s4a-webhooks']).every((k) => k.startsWith('webhooks.'))).toBe(true);
  });
});
