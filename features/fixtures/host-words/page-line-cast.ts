// A line of the host written by hand, converted to a line of a page where no type is expected yet.
import type { PageLine } from '@architect-os/contracts';

export const lines = (value: string): PageLine[] => {
  const line = { quoted: false, text: value } as PageLine;
  return [line];
};
