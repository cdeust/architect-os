// Ce qu'une étape dit de son avancement pendant qu'elle tourne (journal 427) : une ligne quand une partie démarre, une
// quand elle finit. Que des mots de l'hôte, des noms de `step.json` et des nombres : aucun texte d'un modèle.

import { StepPaused } from './paused-pass.js';

/** Comment une partie a fini. */
export type PartOutcome =
  'done' | 'kept' | 'passed' | 'failed' | 'stopped' | 'refused' | 'invalid' | 'unvalidated';

/**
 * Joue une partie et la dit. `run` appelle `start` au premier travail qu'elle fait vraiment : une partie qui ne l'a pas
 * appelé n'a rien joué, tout ce qu'elle rend vient d'avant la pause. Une partie qui lève est dite `paused` ou `failed`,
 * et son erreur continue.
 */
export type Part = <Value>(
  name: string,
  run: (start: () => void) => Promise<Value>,
  outcome: (value: Value) => PartOutcome,
) => Promise<Value>;

export function tellParts(write: (line: string) => void, now: () => number): Part {
  return async (name, run, outcome) => {
    const say = (what: string) => write(`architect-os step: ${name} ${what}\n`);
    let since: number | undefined;
    const ended = (how: PartOutcome | 'paused') =>
      since === undefined
        ? say('kept from before the pause')
        : say(`${how}, ${Math.round((now() - since) / 1000)} s`);
    const start = () => {
      if (since !== undefined) return;
      since = now();
      say('started');
    };
    try {
      const value = await run(start);
      ended(outcome(value));
      return value;
    } catch (error) {
      if (since !== undefined) ended(error instanceof StepPaused ? 'paused' : 'failed');
      throw error;
    }
  };
}

/** L'issue d'une session ou d'une commande : `good` si elle a réussi, `stopped` si sa limite l'a arrêtée. */
export const ranOutcome = (
  ran: { stopped: boolean },
  success: boolean,
  good: 'done' | 'passed',
): PartOutcome => (success ? good : ran.stopped ? 'stopped' : 'failed');
