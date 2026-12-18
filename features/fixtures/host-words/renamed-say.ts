// `say` imported under another name and called as a function.
import { say as words, type Said } from '@architect-os/contracts';

export const said = (value: string): Said => words(Object.assign([value], { raw: [value] }));
