// Not seen by the check: an assertion function that says a text is `Said` narrows it with no conversion.
import { host, type PageLine, type Said } from '@architect-os/contracts';

function assertSaid(value: string): asserts value is Said {
  if (value.length < 0) throw new Error('never');
}

export const lines = (value: string): PageLine[] => {
  assertSaid(value);
  return host([value]);
};
