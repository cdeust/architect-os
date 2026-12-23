// The decisions of a pass that are proved, asked of the tables that the programs `rattle/build_pass` and
// `rattle/session_incident` printed (docs/design/journal/427.md). This file has the facts and the answers, never the rule.
// The other components take their own table from `provedIn`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionsIn, type Decide } from '@architect-os/contracts';
import { PKG } from './package-root.js';
import type { PauseCode } from './step-record.js';

/**
 * The decisions of one program of `rattle/`, from the committed copy of what it prints. A fact keeps its name of
 * TypeScript: `samePass` is `same_pass` in the table. A question that the table has no answer for throws.
 */
export const provedIn =
  (program: string): Decide =>
  (decision, facts) => {
    const table = readFileSync(join(PKG, '../../rattle/tables', `${program}.tsv`), 'utf8');
    const named = Object.entries(facts).map(([name, fact]) => [
      name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      fact,
    ]);
    return decisionsIn(table)(decision, Object.fromEntries(named) as Parameters<Decide>[1]);
  };

/** Ce qui a arrêté une session ou un contrôle, par oui ou par non. */
export interface StopFacts {
  /** L'hôte n'a pas pu démarrer le processus. */
  readonly hostFailed: boolean;
  /** Il a abouti. */
  readonly finished: boolean;
  /** L'API ne sert plus de modèle pour l'instant. */
  readonly modelAway: boolean;
  /** Elle refuse le compte. */
  readonly accountRefused: boolean;
  /** La fin de la machine l'a arrêté avant sa propre limite, ou ne lui laissait plus de temps. */
  readonly machineEnded: boolean;
}

/** La pause que ces faits demandent, ou `undefined` : la passe continue, ou c'est son travail qui est refusé. */
export function pauseOf({
  hostFailed = false,
  finished = false,
  modelAway = false,
  accountRefused = false,
  machineEnded = false,
}: Partial<StopFacts>): PauseCode | undefined {
  const facts = { hostFailed, finished, modelAway, accountRefused, machineEnded };
  return some<PauseCode>(provedIn('build_pass')('pause', facts));
}

/** Une passe reprend sa propre pause (`samePass`), et seulement si l'arbre tient le travail qu'elle a mis de côté. */
export const takesUp = ({ samePass, sameWork }: { samePass: boolean; sameWork: boolean }): boolean =>
  provedIn('build_pass')('start', { samePass, sameWork }) === 'resumes';

/** Ce qu'une session ou un contrôle a donné avant la pause vaut encore : il a reçu ce qu'il recevrait, et il est entier. */
export const stillServes = ({ sameInput, whole }: { sameInput: boolean; whole: boolean }): boolean =>
  provedIn('build_pass')('use_of', { sameInput, whole }) === 'serves';

/** Ce qui décide si une passe refusée est suivie d'une autre, par oui ou par non. */
export interface RefusedFacts {
  /** C'est la première : la construction n'a encore rien reçu de son refus. */
  readonly first: boolean;
  /** La construction a changé quelque chose. */
  readonly changed: boolean;
  /** Elle fait mieux que chacune des passes d'avant. */
  readonly better: boolean;
  /** Les limites que l'opérateur a mises dans `step.json` (`relaunch`) ; toutes fausses sans limite. */
  readonly passesSpent: boolean;
  readonly costUnknown: boolean;
  readonly costSpent: boolean;
}

/** Pourquoi rien ne suit une passe refusée, ou `undefined` : une autre part de son commit. */
export function afterRefusal(refused: RefusedFacts) {
  const { first, changed, better, passesSpent, costUnknown, costSpent } = refused;
  const facts = { first, changed, better, passesSpent, costUnknown, costSpent };
  const next = provedIn('build_pass')('next', facts);
  return next === 'another'
    ? undefined
    : (next as
        'STEP_NEXT_NO_PROGRESS' | 'STEP_NEXT_PASS_LIMIT' | 'STEP_NEXT_COST_UNKNOWN' | 'STEP_NEXT_COST_LIMIT');
}

/**
 * What the job of a hosted Build does once Step ended a pass: Step accepted it, refused it on its work, or left it
 * waiting for the model, the account or the machine; none of the three when it could not judge it.
 */
export const afterPass = ({
  passed,
  refused,
  waits,
}: {
  passed: boolean;
  refused: boolean;
  waits: boolean;
}) => provedIn('build_pass')('turn', { passed, refused, waits }) as 'deliver' | 'relaunch' | 'wait' | 'stop';

/**
 * What an attempt of a hosted stage does with the merge that its run reserved: an earlier attempt started the paid
 * sessions, what it kept is here, a person asked for this attempt and not a program.
 */
export const takeUpOf = ({ paid, kept, person }: { paid: boolean; kept: boolean; person: boolean }) =>
  provedIn('build_pass')('take_up', { paid, kept, person }) as 'start' | 'resume' | 'refuse';

/** Ce que le flux d'une session dit du fournisseur, par oui ou par non. */
export interface StreamFacts {
  /** L'amont a refusé le compte. */
  readonly account: boolean;
  /** Il a dit la limite du compte atteinte. */
  readonly limited: boolean;
  /** Il est en panne ou surchargé. */
  readonly down: boolean;
  /** Un modèle a répondu au moins une fois. */
  readonly served: boolean;
  /** L'amont a refusé la session, pour quelque raison que ce soit. */
  readonly refused: boolean;
}

/** La classe d'une session qui n'est pas un rejeu, ou `undefined` pour un rejeu, qui passe ou qui échoue. */
export function incidentOf({ account, limited, down, served, refused }: StreamFacts) {
  const facts = { account, limited, down, served, refused };
  return some<'authentication' | 'rate-limit' | 'upstream' | 'refused' | 'no-model-message'>(
    provedIn('session_incident')('incident', facts),
  );
}

/** The answer, or nothing when the table says `none`. */
const some = <Answer extends string>(answer: string): Answer | undefined =>
  answer === 'none' ? undefined : (answer as Answer);
