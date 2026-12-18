// `say` reached through a namespace and called on a list built at run time.
import * as contracts from '@architect-os/contracts';

export const said = (value: string): contracts.Said =>
  contracts.say(['- ' + value] as unknown as TemplateStringsArray);
