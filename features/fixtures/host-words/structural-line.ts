// A line of the host converted to a type written out, which carries `Said` in a property and is no `PageLine` by name.
import type { PageLine, Said } from '@architect-os/contracts';

export const lines = (value: string): PageLine[] => {
  const line = { quoted: false, text: value } as { readonly quoted: false; readonly text: Said };
  return [line];
};
