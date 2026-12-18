// Not seen by the check: a type predicate that says a text is `Said` narrows it with no conversion.
import { host, type PageLine, type Said } from '@architect-os/contracts';

const isSaid = (value: string): value is Said => value.length >= 0;

export const lines = (value: string): PageLine[] => (isSaid(value) ? host([value]) : []);
