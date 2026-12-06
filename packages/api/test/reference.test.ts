// docs/reference/platform-api.md is generated from openapi.yaml; it must match it, so the docs never drift from the contract.
// After changing the contract: AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OPENAPI_PATH } from '../src/index.js';
import { operations, parseYaml, platformApiReference } from '../src/reference.js';

const FILE = fileURLToPath(new URL('../../../docs/reference/platform-api.md', import.meta.url));
const YAML = readFileSync(OPENAPI_PATH, 'utf8');

describe('docs/reference/platform-api.md', () => {
  it('is the contract, as generated', () => {
    const want = platformApiReference();
    if (process.env.AKA_WRITE_REFERENCE) writeFileSync(FILE, want);
    expect(readFileSync(FILE, 'utf8')).toBe(want);
  });

  it('documents every path and method of openapi.yaml', () => {
    const doc = platformApiReference();
    const ops = operations(parseYaml(YAML));
    // every operationId line of the file is read (the YAML reader misses none)
    expect(ops.length).toBe(YAML.match(/^\s+operationId:/gm)?.length);
    expect(new Set(ops.map((o) => o.path)).size).toBe(YAML.match(/^ {2}\/\S*:\s*$/gm)?.length);
    for (const o of ops) {
      expect(doc, `${o.method} ${o.path}`).toContain(`### \`${o.method} ${o.path}\``);
      expect(doc, `${o.method} ${o.path}`).toContain(String(o.op.operationId));
    }
  });

  it('carries no internal work-item markers', () => {
    expect(platformApiReference()).not.toMatch(/\bS\d-\d+\b|\bQ\d{3,4}\b/);
  });
});

describe('the YAML reader', () => {
  it('reads maps, lists, quoted, plain and block scalars', () => {
    const y = parseYaml([
      'a: 1',
      'b: "x: \\"y\\""',
      "c: 'it''s'",
      'd:',
      '  - name: id',
      '    in: path # a comment',
      '  - plain',
      'e: |',
      '  line one',
      '  line two',
      "'200':",
      '  description: OK',
      'f: []',
    ].join('\n'));
    expect(y).toEqual({ a: 1, b: 'x: "y"', c: "it's", d: [{ name: 'id', in: 'path' }, 'plain'], e: 'line one\nline two', 200: { description: 'OK' }, f: [] });
  });

  it('groups by tag, documents bodies, responses and schemas', () => {
    const doc = platformApiReference([
      'openapi: 3.1.0',
      'info:',
      '  title: T',
      '  version: 1',
      'tags:',
      '  - name: Things',
      '    description: Making things.',
      'security:',
      '  - token: []',
      'paths:',
      '  /v1/things:',
      '    post:',
      '      operationId: make_thing',
      '      tags: [Things]',
      '      summary: Make a thing',
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema:',
      "              $ref: '#/components/schemas/Thing'",
      '      responses:',
      "        '201':",
      '          description: Made.',
      '          content:',
      '            application/json:',
      '              schema:',
      '                type: object',
      '                required: [id]',
      '                properties:',
      '                  id:',
      '                    type: string',
      '  /v1/open:',
      '    get:',
      '      operationId: get_open',
      '      tags: [Open]',
      '      security: []',
      'components:',
      '  securitySchemes:',
      '    token:',
      '      type: http',
      '      scheme: bearer',
      '      description: A session.',
      '  schemas:',
      '    Thing:',
      '      type: object',
      '      properties:',
      '        name:',
      '          type: string',
    ].join('\n'));
    expect(doc).toContain('## Things');
    expect(doc).toContain('## Things\n\nMaking things.\n');
    expect(doc.indexOf('## Things')).toBeLessThan(doc.indexOf('## Open'));
    expect(doc).toContain('- <a id="auth-token"></a>**`token`** (bearer token in `Authorization`): A session.');
    expect(doc).toContain('Operation id: `make_thing` · Auth: [`token`](#auth-token)');
    expect(doc).toContain('Operation id: `get_open` · no token needed');
    expect(doc).toContain('### `POST /v1/things`');
    expect(doc).toContain('Make a thing.');
    expect(doc).toContain('**Request body** (required): [`Thing`](#schema-thing) (`application/json`).');
    expect(doc).toContain('| 201 | Made. | object: `id` (`application/json`) |');
    expect(doc).toContain('### Thing');
    expect(doc).toContain('| `name` | string | no |  |');
  });
});
