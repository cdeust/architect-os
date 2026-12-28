// Où une étape a commencé (docs/design/journal/452.md). Une passe relancée part du commit de la passe refusée, donc ce
// que cette passe change n'est pas ce que l'étape livre : ses contrôles et ses revues reçoivent le changement entier. Ni
// fichier ni processus : `read` donne les textes du commit d'où part la passe.
import type { SourceReader } from './cited-trees.js';
import { parseStepFile, type StepFile } from './step-file.js';
import { sha256, stepRecordSchema } from './step-record.js';

/**
 * Le commit d'où est partie la première passe de l'étape ; `start` est celui d'où part la passe `pass`. Chaque passe
 * relancée nomme celle qu'elle suit et l'empreinte de son enregistrement, que l'admission lie ; cet enregistrement porte
 * le commit d'où elle est partie, et l'empreinte de son `step.json`, qui nomme la passe d'avant. `undefined` quand un de
 * ces textes manque ou n'est pas celui qui est nommé.
 */
export function stepOrigin(start: string, pass: StepFile['pass'], read: SourceReader): string | undefined {
  if (pass === undefined) return start;
  const named = (file: string, digest: string | undefined): unknown => {
    const text = read(`steps/${pass.after}/${file}`);
    return text !== undefined && sha256(text) === digest ? JSON.parse(text) : undefined;
  };
  const record = named('record.json', pass.record_sha256);
  if (record === undefined) return undefined;
  const { tree, inputs } = stepRecordSchema().parse(record);
  const step = named('step.json', inputs['step.json']);
  return step === undefined ? undefined : stepOrigin(tree.commit, parseStepFile(step).pass, read);
}
