// The description of a delivery target (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de
// livraison » ; docs/design/journal/152-la-cible-d-une-livraison.md) : what a delivery to one repository is told, apart
// from how the command itself works on this host (`tools/deliver/deliver.json`). One schema: the delivery command reads
// it (`tools/deliver/src/infrastructure/target-schema.ts`) and the admission of a Step will (journal §152, « Ce qui
// reste »). The file of this repository is `tools/deliver/targets/architect-os.json`.
import { z } from 'zod';
import { checkSchema } from './step-file.js';

// The schemas are built inside functions: a schema at module level is evaluated once, when the file is loaded, and the
// mutation run would replay the whole suite for each of its mutants.

/**
 * The continuous integration a delivery waits for, before it pushes the work branch: the workflow a push of the trial
 * branch starts, its required jobs, and how long the delivery asks (`attempts` runs of a job left without a runner,
 * `polls` questions).
 */
function ciSchema() {
  const label = labelSchema();
  const object = z.strictObject(
    {
      workflow: label,
      jobs: z.array(label).min(1).max(8).refine(different, 'the jobs are all different'),
      // A job label is data, including the names of JavaScript object properties. Zod's
      // record parser skips a reserved key; parse own JSON entries and restore them as data properties.
      dependencies: z
        .custom<Record<string, unknown>>(z.util.isPlainObject)
        .transform(Object.entries)
        .pipe(
          z.array(
            z.tuple([
              label,
              z.strictObject({
                producers: z.array(label).min(1).refine(different, 'the producers are all different'),
                plannedProducers: z
                  .strictObject({
                    prefix: label,
                    suffixes: z
                      .array(label)
                      .min(1)
                      .max(4)
                      .refine(different, 'the suffixes are all different'),
                  })
                  .optional(),
                admissionStep: label,
              }),
            ]),
          ),
        )
        .transform((entries) => Object.fromEntries(entries))
        .optional(),
      attempts: z.number().int().min(1).max(10),
      polls: z.number().int().min(1).max(600),
    },
    { error: neither },
  );
  // Run relationship checks only on a successful parse. During validation of an
  // invalid child, Zod can still hold its intermediate list of dictionary entries.
  const relationships = z
    .custom<z.output<typeof object>>()
    .refine(
      ({ jobs, dependencies = {} }) =>
        Object.entries(dependencies).every(
          ([name, group]) =>
            jobs.includes(name) && group.producers.every((job) => !Object.hasOwn(dependencies, job)),
        ),
      {
        path: ['dependencies'],
        message: 'an aggregate must be required and its producers must be leaf jobs',
      },
    )
    .refine(
      ({ jobs, dependencies = {} }) => {
        const groups = Object.values(dependencies);
        const prefixes = groups.flatMap(({ plannedProducers }) =>
          plannedProducers ? [plannedProducers.prefix] : [],
        );
        const declarations = [...jobs, ...groups.flatMap(({ producers }) => producers), ...prefixes];
        // Each prefix matches its own declaration. A second match exhibits an intersection
        // with a fixed job or with another prefix. Explicit fixed dependencies may be shared.
        return prefixes.every(
          (prefix) => declarations.filter((name) => name.startsWith(prefix)).length === 1,
        );
      },
      {
        path: ['dependencies'],
        message: 'planned family prefixes must be disjoint from other families and fixed jobs',
      },
    );
  return object.pipe(relationships);
}

/**
 * A requirement: `"none"`, the written absence, or its declaration. What a description writes there is judged as the
 * declaration unless it is `"none"`, so that a fault names its own key; a value of another kind, or a key left out, is
 * neither (`neither`).
 */
function requirement<Declaration extends z.ZodType>(written: unknown, declaration: Declaration) {
  return written === 'none' ? z.literal('none') : declaration;
}

/**
 * The message of a value that has not the kind of a declaration, for the `error` of its schema
 * (node_modules/zod/v4/core/errors.d.ts, `$ZodErrorMap`: undefined leaves the message of zod).
 */
function neither(issue: { readonly code?: string }): string | undefined {
  return issue.code === 'invalid_type' ? 'a requirement is "none" or its declaration' : undefined;
}

/** What a description writes for each requirement; undefined where it writes none, or is no object down to there. */
function writtenRequirements(raw: unknown): { checks: unknown; gate: unknown; ci: unknown } {
  const { requires } = (raw ?? {}) as {
    requires?: { step?: { checks?: unknown } | null; gate?: unknown; ci?: unknown } | null;
  };
  return { checks: requires?.step?.checks, gate: requires?.gate, ci: requires?.ci };
}

function different(values: string[]): boolean {
  return new Set(values).size === values.length;
}

function labelSchema() {
  return z.string().regex(/^\P{Cc}{1,64}$/u, 'a label is 1 to 64 characters, none a control character');
}

/** The schema of a description: `raw` is read only to tell which requirements it writes as `"none"`. */
function deliveryTargetSchema(raw: unknown) {
  const written = writtenRequirements(raw);
  const refName = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
    .refine((value) => !value.includes('..'), 'a name holds no ..');
  const path = z
    .string()
    .min(1)
    .refine(
      (value) => !value.startsWith('/') && !value.includes('\\') && !value.includes('..'),
      'a repository path is relative and has no .. nor backslash',
    )
    // A path names a file or a directory, every file under it then counting: written without a final slash.
    .refine((value) => !value.endsWith('/'), 'a path of a file or of a directory does not end with /');
  const word = z
    .string()
    .regex(/^\P{Cc}{1,200}$/u, 'a word of the command is 1 to 200 characters, none a control character');

  const object = z.strictObject({
    description: z.string().min(1),
    repository: z
      .string()
      .regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/)
      .refine(
        (value) => value.split('/').every((segment) => segment !== '.' && segment !== '..'),
        'a segment of the repository is neither . nor ..',
      ),
    remote: refName,
    destination: refName,
    workPrefix: refName.refine((value) => /[-/]$/.test(value), 'a prefix ends with - or /'),
    pullRequestTitle: labelSchema()
      .refine((value) => value.split('${name}').length === 2, 'the title holds ${name} once')
      .refine((value) => !/[@#`]/.test(value), 'the title holds no @, # nor backtick'),
    trialPrefix: refName.refine((value) => /[-/]$/.test(value), 'a prefix ends with - or /'),
    // What a delivery requires before it pushes the work branch. Each key is written: a requirement that is not
    // made says so, `"none"`, and is never left out.
    requires: z.strictObject({
      // The checks of the Step record that must have passed, by the names the Step file gives them (at most 8 there).
      step: z.strictObject({
        checks: requirement(
          written.checks,
          z
            .array(checkSchema().shape.name, { error: neither })
            .min(1)
            .max(8)
            .refine(different, 'the checks are all different'),
        ),
      }),
      // The gate: a command of the host, run in the delivered tree, outside any sandbox (`TARGET_GATE_OUTSIDE_LAUNCHER`).
      gate: requirement(
        written.gate,
        z.strictObject({ command: z.array(word).min(1).max(16) }, { error: neither }),
      ),
      ci: requirement(written.ci, ciSchema()),
    }),
    appendOnly: z.array(path).max(8),
  });
  // The relationships between keys, judged only on a description whose keys each hold.
  const relationships = z
    .custom<z.output<typeof object>>()
    .refine(
      ({ trialPrefix, workPrefix }) =>
        !trialPrefix.startsWith(workPrefix) && !workPrefix.startsWith(trialPrefix),
      { path: ['workPrefix'], message: 'a work branch is never a trial branch' },
    )
    .refine(
      ({ destination, trialPrefix, workPrefix }) =>
        !destination.startsWith(trialPrefix) && !destination.startsWith(workPrefix),
      { path: ['destination'], message: 'the destination is never a trial branch nor a work branch' },
    )
    // The base of an append-only file is the destination commit the gate judged: without a gate there is none.
    .refine(({ appendOnly, requires: { gate } }) => gate !== 'none' || appendOnly.length === 0, {
      path: ['appendOnly'],
      message: 'append-only paths need the base a gate names',
    });
  return object.pipe(relationships);
}

/** A target description the schema accepted. */
export type DeliveryTarget = z.output<ReturnType<typeof deliveryTargetSchema>>;

/**
 * Where a description was read. `launcher`: in the commit of the launcher, a file its repository reviews and records.
 * `host`: a file an operator wrote on the host, outside every checkout.
 */
export type TargetProvenance = 'launcher' | 'host';

/**
 * Checks a parsed JSON value against the schema; the reason is one line naming each fault. A gate command is a program
 * the delivery runs on the host, outside any sandbox, in a tree a session wrote: only a description the launcher
 * commits may declare one, and one read on the host that does is refused, `TARGET_GATE_OUTSIDE_LAUNCHER`.
 */
export function parseDeliveryTarget(
  raw: unknown,
  provenance: TargetProvenance,
): { ok: true; target: DeliveryTarget } | { ok: false; reason: string } {
  const parsed = deliveryTargetSchema(raw).safeParse(raw);
  if (!parsed.success) {
    const reason = parsed.error.issues
      .map((issue) => `$.${issue.path.join('.')} ${issue.message}`)
      .join('; ');
    return { ok: false, reason };
  }
  if (provenance === 'host' && parsed.data.requires.gate !== 'none') {
    return {
      ok: false,
      reason:
        '$.requires.gate TARGET_GATE_OUTSIDE_LAUNCHER: only a description the launcher commits declares a gate command',
    };
  }
  return { ok: true, target: parsed.data };
}
