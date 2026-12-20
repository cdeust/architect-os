// Not seen by the check: a generic function converts inside its body, and the type `Said` is inferred at the call.
import { host, type PageLine, type Said } from '@architect-os/contracts';

const cast = <T>(value: unknown): T => value as T;

export const lines = (value: string): PageLine[] => host([cast<Said>(value)]);
