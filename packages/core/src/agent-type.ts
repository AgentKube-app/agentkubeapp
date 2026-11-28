// The agent's type, read from a local agent file (open-source-cli.md §7): the `engine:` field, else its shape (steps
// or a prompt). Cloud mode does not need it (the API knows the agent); it is read only when a file is given. The API checks
// it again.
import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { parseAgent, splitFrontmatter } from '@agentkubeapp/spec';

export function agentTypeOf(source: string): string | null {
  const { fm } = splitFrontmatter(source);
  if (fm === null) return null;
  let front: unknown;
  try { front = YAML.parse(fm); } catch { return null; }
  if (!front || typeof front !== 'object') return null;
  const engine = (front as { engine?: unknown }).engine;
  if (typeof engine === 'string' && engine.trim()) return engine.trim();
  return parseAgent(source).agent?.steps.length ? 'steps' : 'prompt';
}
export const agentTypeOfFile = (file: string) => agentTypeOf(readFileSync(file, 'utf8'));
