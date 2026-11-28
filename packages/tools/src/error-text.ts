// The end of a tool's error text (R5a F-A 7): tracebacks end with the exception, so the last characters are kept.
// Lives under tools/ so the connector bundle can use it without pulling in the engine.
export const TOOL_ERROR_MAX_CHARS = 1500;

/** The last `max` characters of an error, marked as cut when longer. */
export function keepErrorEnd(error: string, max = TOOL_ERROR_MAX_CHARS): string {
  if (error.length <= max) return error;
  return `… (${error.length - max} earlier characters cut) ${error.slice(-max)}`;
}
