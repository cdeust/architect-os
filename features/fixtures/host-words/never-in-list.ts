// A value converted to `never` in a list with no expected type: the union of the list hides it before the page.
import { host, say, type PageLine } from '@architect-os/contracts';

export const lines = (value: string, empty: boolean): PageLine[] => {
  const words = empty ? [say`None.`] : [('- ' + value) as never];
  return host(words);
};
