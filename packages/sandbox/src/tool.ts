import { readFileSync } from 'node:fs';
import { isStateLogTemplate, StateJournal } from './state-journal.js';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import type { AuthProxyOptions, CredentialSource, RelayOptions } from './auth-proxy.js';
import { isCanonicalProgram, PROGRAM_NOT_CANONICAL } from './program-path.js';

/**
 * Le mot qui ferme toute skill et toute commande de la session : « Disable all skills and commands » (aide de Claude
 * Code 2.1.326, `claude --help`). Mesuré en vraie sandbox, il tient seul, avec ou sans `--bare`, par l'outil `Skill` comme
 * par un prompt qui commence par `/` (features/sandbox/native-skill.feature, journal §229).
 */
export const NO_SKILLS = '--disable-slash-commands';

/**
 * Le prompt du rejeu de la revue de la CI (`ci-review.json`, journal §223), exempt de `NO_SKILLS` : sa session charge
 * les commandes de son dossier comme la CI, et ce dossier est l'arbre de la base, que l'hôte pose depuis le lanceur
 * (`writeCiReviewInput`, specimen-tool.ts), jamais un worktree qu'une session a écrit.
 */
export const CI_REVIEW_PROMPT = 'prompts/ci-review.md';

/**
 * Le prompt de la revue d'une étape (`review.json`), exempt de `NO_SKILLS` à deux conditions mécaniques : la commande
 * porte `--bare` (sous lequel Claude Code 2.1.326 ne donne pas l'outil `Skill` et ne résout aucune skill, mesuré en vraie
 * sandbox) et aucun de ses mots ne donne l'outil `Skill`. Avec le drapeau, la revue a tenu 8 rejeux sur 12, sans lui 11
 * sur 11 (journal §229).
 */
export const REVIEW_PROMPT = 'prompts/review.md';

/** Un mot de commande qui nomme l'outil `Skill` (`--allowedTools Skill`, `--tools Bash,Skill`, `Skill(x)`). */
const namesSkill = (word: string): boolean => /(^|[\s,])Skill([\s,(]|$)/.test(word);

/** Description d'un outil lancé sous srt : `code.json` pour l'outil de code de 1a.0. */
const ToolFields = z.strictObject({
  description: z.string().min(1),
  /** Gabarit de `profiles/`. */
  profile: z.string().min(1),
  /** argv de base ; les arguments de l'appelant suivent. */
  command: z.array(z.string().min(1)).min(1),
  /**
   * Prompt système de la session : fichier du lanceur, relatif à `packages/sandbox`, passé par
   * `--append-system-prompt-file`. Il ne vient jamais du worktree visé, qu'une session précédente a pu écrire. Absent
   * du disque, la session ne démarre pas.
   */
  launcherPromptFile: z
    .string()
    .min(1)
    .refine((file) => !isAbsolute(file) && !file.split('/').includes('..'), {
      message: 'chemin relatif à packages/sandbox, sans ..',
    }),
  /** Proxy d'authentification de l'hôte (`auth-proxy.ts`). */
  authProxy: z.strictObject({
    upstream: z.url({ protocol: /^https$/ }),
    routes: z.array(z.string().min(2).startsWith('^')).min(1),
    betas: z.array(z.string().min(1)),
    /** Politique du corps des requêtes (`request-policy.ts`). */
    policy: z.strictObject({
      bodyFields: z.array(z.string().min(1)).min(1),
      maxBodyBytes: z.number().int().positive(),
    }),
    /**
     * La commande OAuth du trousseau, lancée sans shell ni `PATH` dans l'environnement fermé de
     * `credentialCommandOutput` : son programme est un chemin absolu en forme canonique.
     */
    credentialCommand: z.tuple(
      [z.string().refine(isCanonicalProgram, { message: PROGRAM_NOT_CANONICAL })],
      z.string().min(1),
    ),
    /** `${state}` seul est résolu. */
    usageLog: z.string().refine(isStateLogTemplate, 'invalid runtime state log path'),
  }),
});
/**
 * Une commande sans `NO_SKILLS` est refusée, hors du rejeu de la revue de la CI et de la revue d'une étape qui garde
 * `--bare` sans donner `Skill`.
 */
export const ToolSchema = ToolFields.refine(
  (tool) =>
    tool.command.includes(NO_SKILLS) ||
    tool.launcherPromptFile === CI_REVIEW_PROMPT ||
    (tool.launcherPromptFile === REVIEW_PROMPT &&
      tool.command.includes('--bare') &&
      !tool.command.some(namesSkill)),
  {
    message: `une session sans ${NO_SKILLS} chargerait les skills et les commandes de son dossier`,
    path: ['command'],
  },
);
export type Tool = z.infer<typeof ToolSchema>;

export const parseTool = (raw: unknown): Tool => ToolSchema.parse(raw);
export const loadTool = (file: string): Tool =>
  // Stryker disable next-line StringLiteral: équivalent: sans encodage, JSON.parse lit le Buffer comme sa chaîne UTF-8.
  parseTool(JSON.parse(readFileSync(file, 'utf8')));

/**
 * Les options du proxy d'authentification : celles de `code.json`, le jeton de la session, la source de l'identifiant
 * de l'hôte ; `${state}` désigne le dossier persistant de la racine admise.
 */
export function authProxyOptions(
  tool: Tool,
  sessionToken: string,
  credential: CredentialSource,
  runtimeRoot: string | undefined,
  scheme: RelayOptions['scheme'] = 'bearer',
): AuthProxyOptions {
  const { upstream, routes, betas, policy, usageLog } = tool.authProxy;
  return {
    upstream,
    routes,
    betas,
    policy,
    scheme,
    sessionToken,
    credential,
    usageLog: new StateJournal(runtimeRoot, usageLog),
  };
}
