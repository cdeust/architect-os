import { readFileSync } from 'node:fs';
import { isStateLogTemplate, StateJournal } from './state-journal.js';
import { findPackageJSON } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import type { ToolFile } from './builder.js';
import { z } from 'zod';
import type { AuthProxyOptions, CredentialSource, RelayOptions } from './auth-proxy.js';
import { isCanonicalProgram, PROGRAM_NOT_CANONICAL } from './program-path.js';

/** Description d'un outil lancé sous srt : `code.json` pour l'outil de code de 1a.0. */
export const ToolSchema = z.strictObject({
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
export type Tool = z.infer<typeof ToolSchema>;

export const parseTool = (raw: unknown): Tool => ToolSchema.parse(raw);
/**
 * The journal the authentication proxy of a tool file appends a line to for each answer, at the path its tool file
 * names, the one source of that path (docs/design/journal/283.md).
 */
export const usageJournal = (tool: ToolFile, runtimeRoot: string | undefined): StateJournal =>
  new StateJournal(
    runtimeRoot,
    // The package root, whether this module runs from its source or from its build.
    loadTool(join(dirname(findPackageJSON(import.meta.url)!), tool)).authProxy.usageLog,
  );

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
