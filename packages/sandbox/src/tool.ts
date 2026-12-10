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
 * Les deux outils exempts de `NO_SKILLS`, chacun par son prompt et sa commande exacte, mot pour mot : une liste fermée,
 * jamais une recherche de mots refusés. Le rejeu de la revue de la CI (`ci-review.json`, journal §223) charge les
 * commandes de son dossier comme la CI, et ce dossier est l'arbre de la base, que l'hôte pose depuis le lanceur
 * (`writeCiReviewInput`, specimen-tool.ts). La revue d'une étape (`review.json`) garde `--bare`, sous lequel Claude Code
 * 2.1.326 ne donne pas l'outil `Skill` et ne résout aucune skill (mesuré en vraie sandbox) ; avec le drapeau, son
 * spécimen a tenu 8 rejeux sur 12, sans lui 11 sur 11 (journal §229). Toute autre commande pour ces prompts, un mot
 * ajouté, retiré ou changé, est refusée.
 */
export const SKILLS_FLAG_EXEMPT: readonly { readonly prompt: string; readonly command: readonly string[] }[] =
  [
    {
      prompt: 'prompts/ci-review.md',
      command: ['claude', '--settings', '${config}/settings.json', '--strict-mcp-config'],
    },
    {
      prompt: 'prompts/review.md',
      command: [
        'claude',
        '--bare',
        '--settings',
        '${config}/settings.json',
        '--strict-mcp-config',
        '--setting-sources',
        'user',
      ],
    },
  ];

/**
 * Les sources de réglages qu'une session lit : `user` seule, le fichier que le lanceur écrit dans `${config}` (refusé en
 * écriture à la session par srt), jamais `project` ni `local`, les `.claude/settings*.json` du worktree. Sous `--bare`,
 * Claude Code 2.1.326 lit encore l'`env` du `.claude/settings.json` du worktree, mesuré en vraie sandbox (journal §229,
 * features/sandbox/native-skill.feature) ; il n'en ignore les `permissions.allow` que si le dossier n'est pas de confiance.
 * Le rejeu de la CI en est exempt par sa commande exacte : la CI lit les réglages de la base, que l'hôte pose.
 */
export const SETTING_SOURCES = ['--setting-sources', 'user'];

/** Vrai si la commande porte `SETTING_SOURCES`, ses deux mots à la suite. */
const readsOnlyUserSettings = (command: readonly string[]): boolean =>
  command.some((word, index) => word === SETTING_SOURCES[0] && command[index + 1] === SETTING_SOURCES[1]);

/** Vrai si l'outil est l'un des exempts : son prompt et sa commande exacte. */
const exempt = (tool: {
  readonly launcherPromptFile: string;
  readonly command: readonly string[];
}): boolean =>
  SKILLS_FLAG_EXEMPT.some(
    ({ prompt, command }) =>
      tool.launcherPromptFile === prompt &&
      tool.command.length === command.length &&
      command.every((word, index) => tool.command[index] === word),
  );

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
 * Une commande est refusée sans `NO_SKILLS` et `SETTING_SOURCES`, hors des commandes exactes de `SKILLS_FLAG_EXEMPT`
 * (celle de la revue porte `SETTING_SOURCES`).
 */
export const ToolSchema = ToolFields.refine(
  (tool) => exempt(tool) || (tool.command.includes(NO_SKILLS) && readsOnlyUserSettings(tool.command)),
  {
    message: `une session sans ${NO_SKILLS} ni ${SETTING_SOURCES.join(' ')} chargerait les skills, les commandes ou les réglages de son dossier`,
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
