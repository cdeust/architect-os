// A value typed `any`, from JSON, where a line of the host is expected.
import { host, type PageLine } from '@architect-os/contracts';

export const lines = (json: string): PageLine[] => host([JSON.parse(json).name]);
