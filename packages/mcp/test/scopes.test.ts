// The door's scopes are the one list (spec OAUTH_SCOPES): what discovery and the 401 challenge name.
import { describe, expect, it } from 'vitest';
import { OAUTH_SCOPES } from '@agentkubeapp/spec';
import { SCOPES } from '../src/index.js';

describe('the MCP door\'s scopes', () => {
  it('are spec\'s nine, in its order', () => {
    expect([...SCOPES]).toEqual([...OAUTH_SCOPES]);
    expect(SCOPES).toHaveLength(9);
  });
});
