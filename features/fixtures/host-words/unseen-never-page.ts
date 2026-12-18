// Not seen by the check: the value converted to `never` in another module, which lays out no page, enters a line here.
import { host, type PageLine } from '@architect-os/contracts';
import { shown } from './unseen-never-source.js';

export const lines = (value: string): PageLine[] => host([shown(value)]);
