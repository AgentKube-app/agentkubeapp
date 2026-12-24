// What a tool waiting for an approval says (one text for the CLI and the AI apps): who has to approve it, and what it installs.
import { describe, expect, it } from 'vitest';
import { agentChatWaitingText } from '../src/index.js';

const title = 'install vite 5.4.10 despite 1 security advisory';
describe('agentChatWaitingText', () => {
  it('the person asking may approve; else who does; the packages; an older server says neither', () => {
    const you = agentChatWaitingText({ title, approver: { you: true, who: 'Owner' } }, 's_1', 'app');
    expect(you).toContain(`You need to approve this before it works: ${title}.`);
    expect(you).toContain('reload_agent_chat with conversation "s_1"');
    const other = agentChatWaitingText({ title, packages: ['sharp 0.33.5 (npm)'], approver: { you: false, who: 'Owner' } }, 's_1', 'cli');
    expect(other).toContain(`Owner needs to approve this before it works: ${title}.`);
    expect(other).toContain('Approving installs on your gateway: sharp 0.33.5 (npm).');
    expect(other).toContain('aka conversation s_1 setup');
    expect(agentChatWaitingText({ title }, 's_1', 'app')).toMatch(/^Waiting for approval in the Inbox on AgentKube.app: /);
  });
});
