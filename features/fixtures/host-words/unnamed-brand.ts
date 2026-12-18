// A text converted to the brand of the words of the host under no name of the contracts.
import type { Said } from '@architect-os/contracts';

type Mark = Said extends string & infer Brand ? Brand : never;

export const said = (value: string): Said => {
  const marked = value as string & Mark;
  return marked;
};
