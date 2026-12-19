// A text converted to a number between the literal parts of a template of `say`.
import { say, type Said } from '@architect-os/contracts';

export const said = (value: string): Said => say`- ${value as unknown as number}`;
