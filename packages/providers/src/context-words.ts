// The words of a provider's "too long for the model" errors that come in order on one line (`/maximum.*tokens/`). Read line
// by line, so the time grows with the text's length only: an error body comes from outside and can be any size.
const inOrder = (line: string, first: RegExp, then: RegExp): boolean => {
  const m = first.exec(line);
  return !!m && then.test(line.slice(m.index + m[0].length));
};
/** `/maximum.*tokens|tokens.*(limit|exceed)/i` */
export const saysTokenLimit = (text: string): boolean =>
  text.split(/[\n\r\u2028\u2029]/).some((line) => inOrder(line, /maximum/i, /tokens/i) || inOrder(line, /tokens/i, /limit|exceed/i));
