// Manual smoke test: `OPENROUTER_KEY=... npx tsx src/providers/probe.ts`
import { OpenAIChatAdapter } from './openai-chat.js';

async function main(): Promise<void> {
  const key = process.env.OPENROUTER_KEY;
  if (!key) {
    console.log('set OPENROUTER_KEY');
    return;
  }
  const adapter = new OpenAIChatAdapter('openrouter', {
    protocol: 'openai-chat',
    base_url: 'https://openrouter.ai/api/v1',
    api_key: key,
    headers: { 'HTTP-Referer': 'http://localhost:4000', 'X-Title': 'AgentKubeApp' },
  });
  const res = await adapter.complete({
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    messages: [{ role: 'user', content: 'Reply with one short sentence: what is AgentKubeApp?' }],
    maxTokens: 60,
  });
  console.log('text:', res.text);
  console.log('finish:', res.finishReason);
  console.log('usage:', res.usage);
}

main().catch((err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exitCode = 1;
});
