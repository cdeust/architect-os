// A value converted to `never`, which every type accepts, where a word of the host is expected.
import { host, type PageLine } from '@architect-os/contracts';

export const lines = (value: string): PageLine[] => host([('- ' + value) as unknown as never]);
