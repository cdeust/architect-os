// A text made words of the host by `worded`, which only the parsing of the form may call.
import { worded, type Said } from '@architect-os/contracts';

export const said = (value: string): Said => worded('- ' + value);
