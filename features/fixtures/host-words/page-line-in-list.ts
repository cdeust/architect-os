// A line converted inside a list of lines.
import type { PageLine } from '@architect-os/contracts';

export const lines = (value: string): PageLine[] => [{ quoted: true, text: value } as PageLine];
