import { isStateLogTemplate } from '@architect-os/sandbox/state-journal';
// The strict zod schema of `tools/deliver/deliver.json` (docs/design/orchestration-fable-5-2.md §14): how the command
// works on this host. zod lives in infrastructure, like in the other tools: the domain holds the type and the port
// `ParseConfig`. The schema of a target description is `packages/sandbox/src/delivery-target.ts`.
import { z } from 'zod';
import type { DeliverConfig, ParseConfig } from '../domain/config.js';

/**
 * The closed set of the names of the host that the delivery may give to git and to the client of the forge: the
 * descriptive file chooses a part of it; adding a name is a change of code (docs/design/orchestration-fable-5-2.md
 * §14, « Un environnement fermé pour git »).
 */
function hostVariables() {
  return [
    'PATH',
    'HOME',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TMPDIR',
    'SSH_AUTH_SOCK',
    'XDG_CONFIG_HOME',
    'GH_TOKEN',
    'GITHUB_TOKEN',
  ] as const;
}

function configSchema(): z.ZodType<DeliverConfig> {
  const different = (values: string[]): boolean => new Set(values).size === values.length;
  const count = (): z.ZodNumber => z.number().int().min(1);

  // Strict: a key of a target description (`packages/sandbox/src/delivery-target.ts`) is refused here.
  return z.strictObject({
    description: z.string().min(1),
    gateLog: z
      .string()
      .regex(/^reports\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'the gate log is a filename under reports/'),
    log: z
      .string()
      .startsWith('${state}/', 'the log path starts with ${state}/')
      .refine(isStateLogTemplate, 'the log path has only ordinary components'),
    environment: z.array(z.enum(hostVariables())).min(1).refine(different, 'the variables are all different'),
    // The longest wait of a Node timer, 2^31 - 1 milliseconds: a longer one fires at once.
    // source: https://nodejs.org/api/timers.html#settimeoutcallback-delay-args
    pollSeconds: count().max(2_147_483),
    pullRequestPolls: count(),
  });
}

export const parseDeliverConfig: ParseConfig = (raw) => {
  const parsed = configSchema().safeParse(raw);
  if (parsed.success) return { ok: true, config: parsed.data };
  const reason = parsed.error.issues.map((issue) => `$.${issue.path.join('.')} ${issue.message}`).join('; ');
  return { ok: false, reason };
};
