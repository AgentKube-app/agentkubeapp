// Secret references in agent, tool and skill files (`${NAME}`): part of the file format, shared with the connector's
// inventory (packages/connector). Values never travel; only names.

/** A secret's name, as Keys and secrets and the connector's inventory accept it. */
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SECRET_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** The `${NAME}` references in a text, in order of first use, each once. */
export function secretRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(SECRET_REF)) if (SECRET_NAME.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out;
}
