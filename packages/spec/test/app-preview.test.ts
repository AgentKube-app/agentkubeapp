// App preview: the shared start-command addition and how a conversation's tool results carry the local link.
import { describe, expect, it } from 'vitest';
import { APP_PREVIEW_WORDS, appPreviewForLink, appPreviewRunArgs, conversationAppPreview, isAppPreviewUrl, latestAppPreview, safeLinkHref } from '../src/index.js';

const url = 'http://localhost:8800/example-2/react-app/AbCdEfGhIjKlMnOpQrStUv/';

describe('app preview', () => {
  it('adds the one local port and the variable, never on a shared network namespace', () => {
    expect(appPreviewRunArgs(false)).toEqual(['-p', '127.0.0.1:8800:8800', '-e', 'AGENTKUBEAPP_PREVIEW_LOCAL=http://localhost:8800']);
    expect(appPreviewRunArgs(true)).toEqual([]);
  });

  it('accepts only http(s) links of the /<org>/<agent>/<id>/ shape', () => {
    expect(isAppPreviewUrl(url)).toBe(true);
    expect(isAppPreviewUrl('javascript:alert(1)')).toBe(false);
    expect(isAppPreviewUrl('http://localhost:8800/example-2/react-app/short/')).toBe(false);
    expect(isAppPreviewUrl('http://localhost:8800/')).toBe(false);
  });

  it('finds the newest preview among tool results, skipping failures and other results', () => {
    const older = 'http://localhost:8800/example-2/react-app/0000000000000000000000/';
    const results = [
      { skill: 'app-preview-run', result: { ok: true, localUrl: older } },
      { skill: 'app-preview-run', result: JSON.stringify({ ok: true, localUrl: url, expires: '2026-12-02T10:30:00Z' }) },
      { skill: 'app-preview-run', error: 'failed', result: { localUrl: older } },
      { skill: 'other', result: { ok: true } },
    ];
    expect(latestAppPreview(results)).toEqual({ localUrl: url, expires: '2026-12-02T10:30:00Z', tool: 'app-preview-run' });
    expect(latestAppPreview([])).toBeUndefined();
    expect(latestAppPreview(undefined)).toBeUndefined();
  });

  it('reads the conversation answer\'s appPreview, else its tool results', () => {
    expect(conversationAppPreview({ appPreview: { localUrl: url, expires: 'x', minutes: 30 } })).toEqual({ localUrl: url, expires: 'x', minutes: 30 });
    expect(conversationAppPreview({ appPreview: { localUrl: 'javascript:alert(1)' } })).toBeUndefined();
    expect(conversationAppPreview({ actionResults: [{ skill: 'app-preview-run', result: { localUrl: url, minutes: 45 } }] })).toEqual({ localUrl: url, minutes: 45, tool: 'app-preview-run' });
    expect(conversationAppPreview({ actionResults: [{ skill: 'app-preview-run', result: `{"ok":true,"localUrl":"${url}","stdout":"…` }] })).toEqual({ localUrl: url, tool: 'app-preview-run' });
    expect(conversationAppPreview(null)).toBeUndefined();
  });

  it('opens only http(s) links', () => {
    expect(safeLinkHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeLinkHref('javascript:alert(1)')).toBeUndefined();
    expect(safeLinkHref('JaVaScRiPt:alert(1)')).toBeUndefined();
    expect(safeLinkHref('data:text/html,<b>x</b>')).toBeUndefined();
    expect(safeLinkHref('ftp://x')).toBeUndefined();
  });

  it('knows a link to the conversation\'s app preview', () => {
    const p = { localUrl: url, tool: 'app-preview-run' };
    expect(appPreviewForLink(url, p)).toEqual(p);
    expect(appPreviewForLink(`${url}#/about`, p)).toEqual({ ...p, localUrl: `${url}#/about` });
    const newer = 'http://localhost:8800/example-2/react-app/ZZZZZZZZZZZZZZZZZZZZZZ/';
    expect(appPreviewForLink(newer, p)).toEqual({ localUrl: newer, tool: 'app-preview-run' });
    expect(appPreviewForLink('http://localhost:9999/example-2/react-app/AbCdEfGhIjKlMnOpQrStUv/', p)).toBeUndefined();
    expect(appPreviewForLink('http://localhost:8800/docs', p)).toBeUndefined();
    expect(appPreviewForLink('https://example.com/', p)).toBeUndefined();
    expect(appPreviewForLink(url, undefined)).toBeUndefined();
  });

  it('has the console and CLI words', () => {
    expect(APP_PREVIEW_WORDS).toMatchObject({ title: 'App preview', back: 'Back', reload: 'Reload', newTab: 'Open in new tab' });
  });
});
