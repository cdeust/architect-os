// The words of the command `deliver`, read.

export const usage = (): string => 'usage: deliver <name> [--until ci | --draft]';

export interface Arguments {
  name: string;
  until: 'end' | 'ci';
  draft?: true;
}

/** One name, optional `--until ci` or `--draft` once. A draft is an entire delivery. */
export function parseArguments(argv: readonly string[]): Arguments | undefined {
  const rest = [...argv];
  const at = rest.indexOf('--until');
  let until: Arguments['until'] = 'end';
  if (at !== -1) {
    if (rest[at + 1] !== 'ci') return undefined;
    rest.splice(at, 2);
    until = 'ci';
  }
  const draftAt = rest.indexOf('--draft');
  if (draftAt !== -1) {
    if (until === 'ci') return undefined;
    rest.splice(draftAt, 1);
  }
  const [name, ...others] = rest;
  if (name === undefined || others.length > 0 || name.startsWith('-')) return undefined;
  return { name, until, ...(draftAt === -1 ? {} : { draft: true }) };
}
