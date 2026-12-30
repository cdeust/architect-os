// Where the first pass of a delivered step started (docs/design/journal/452.md, 506.md): read from the texts the
// delivered commit holds, each at the SHA-256 the text before it names, by the one rule the Step follows
// (packages/sandbox/src/step-origin.ts). The record of the delivered pass binds the step file this starts from.
import { parseStepFile, sha256, stepOrigin } from '@architect-os/sandbox';
import { stepRecordSchema } from '@architect-os/sandbox/step-record';
import type { Repository, StepOrigin } from '../domain/ports.js';

export function committedOrigin(repository: Pick<Repository, 'committedFile'>): StepOrigin {
  return (hash, step) => {
    const read = (path: string): string | undefined => {
      const bytes = repository.committedFile(hash, path);
      return bytes === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    };
    const [record, file] = ['record.json', 'step.json'].map((name) => read(`steps/${step}/${name}`));
    if (record === undefined || file === undefined) return undefined;
    const { tree, inputs } = stepRecordSchema().parse(JSON.parse(record));
    if (sha256(file) !== inputs['step.json']) return undefined;
    return stepOrigin(tree.commit, parseStepFile(JSON.parse(file)).pass, read);
  };
}
