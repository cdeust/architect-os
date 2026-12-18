// A value typed `any` in a list with no expected type, then the list given as lines of the host.
import { host, say, type PageLine } from '@architect-os/contracts';

export const lines = (json: string, empty: boolean): PageLine[] => {
  const words = empty ? [say`None.`] : [JSON.parse(json)];
  return host(words);
};
