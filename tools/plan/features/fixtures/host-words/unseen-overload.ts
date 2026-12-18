// Not seen by the check: an overload declares `Said` as its result, and its implementation returns any text.
import { host, type PageLine, type Said } from '@architect-os/contracts';

function said(value: string): Said;
function said(value: string): string {
  return value;
}

export const lines = (value: string): PageLine[] => host([said(value)]);
