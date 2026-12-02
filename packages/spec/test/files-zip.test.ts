// Download all (.zip): the stored zip is a valid archive (the Node zip reader of the file renderers reads it back) with the
// folder paths kept, and the shared words.
import { describe, expect, it } from 'vitest';
import { DOWNLOAD_ALL_ZIP, conversationZipName, storedZip, zipNames } from '../src/index.js';

describe('Download all (.zip)', () => {
  it('a stored zip keeps folder paths', () => {
    const enc = new TextEncoder();
    const z = storedZip([{ name: 'app/src/App.jsx', data: enc.encode('App') }, { name: 'quote.pdf', data: enc.encode('%PDF') }]);
    expect(zipNames(z).map((e) => e.name)).toEqual(['app/src/App.jsx', 'quote.pdf']);
    expect(storedZip([]).length).toBe(22);
  });
  it('words and the file name', () => {
    expect(DOWNLOAD_ALL_ZIP).toBe('Download all (.zip)');
    expect(conversationZipName('s_abc')).toBe('s_abc.zip');
    expect(conversationZipName('../x')).toBe('---x.zip');
  });
});
