// The description of a delivery target (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de
// livraison » ; docs/design/journal/152-la-cible-d-une-livraison.md) : what a delivery to one repository is told, apart
// from how the command itself works on this host (`tools/deliver/deliver.json`). The file of this repository is
// `tools/deliver/targets/architect-os.json`.
//
// This module holds the schema and its two readings. A gate command is a program the delivery runs on the host,
// outside any sandbox, in a tree a session wrote: `parseLauncherDeliveryTarget` alone can yield a description that
// declares one, and it is for the description the commit of the launcher records. A rule of the architecture guard
// (`launcher-delivery-target-only-from-the-launcher-reader`, .dependency-cruiser.cjs) lets production import this
// module from two files only: the reader of the launcher's object store
// (`tools/deliver/src/infrastructure/launcher-target.ts`), and `delivery-target.ts`, which gives every other caller
// the reading of a description an operator wrote on the host, `parseHostDeliveryTarget`, whose schema holds no gate.
import { z } from 'zod';
import { checkSchema } from './step-file.js';
import { skillNameSchema } from './target-skills.js';
import { prepareSchema, upstreamRelationships, upstreamSchema } from './target-upstream.js';

// The schemas are built inside functions: a schema at module level is evaluated once, when the file is loaded, and the
// mutation run would replay the whole suite for each of its mutants.

/**
 * The continuous integration a delivery waits for, before it pushes the work branch: the workflow a push of the trial
 * branch starts, and its required jobs.
 */
function ciSchema() {
  // Run relationship checks only on a successful parse. During validation of an
  // invalid child, Zod can still hold its intermediate list of dictionary entries.
  return ciDeclarationSchema().pipe(
    z
      .custom<CiDeclaration>()
      .refine(aggregatesOverLeafJobs, {
        path: ['dependencies'],
        message: 'an aggregate must be required and its producers must be leaf jobs',
      })
      .refine(plannedPrefixesDisjoint, {
        path: ['dependencies'],
        message: 'planned family prefixes must be disjoint from other families and fixed jobs',
      }),
  );
}

/** The keys of `requires.ci`, each judged alone: the relationships between them are `ciSchema`'s. */
function ciDeclarationSchema() {
  const label = labelSchema();
  return z.strictObject(
    {
      workflow: label,
      jobs: z.array(label).min(1).refine(different, 'the jobs are all different'),
      dependencies: ciDependenciesSchema(),
    },
    { error: neither },
  );
}

/** A family of jobs the run numbers itself. The suffix of a job whose name ends with its number is the empty text. */
function plannedFamilySchema() {
  const suffix = z.string().regex(/^\P{Cc}*$/u, 'a suffix holds no control character');
  return z.strictObject({
    prefix: labelSchema(),
    suffixes: z.array(suffix).min(1).refine(different, 'the suffixes are all different'),
  });
}

/** The aggregate jobs of a CI, each with the jobs that produce what it waits for. */
function ciDependenciesSchema() {
  const label = labelSchema();
  // A job label is data, including the names of JavaScript object properties. Zod's
  // record parser skips a reserved key; parse own JSON entries and restore them as data properties.
  return z
    .custom<Record<string, unknown>>(z.util.isPlainObject)
    .transform(Object.entries)
    .pipe(
      z.array(
        z.tuple([
          label,
          z.strictObject({
            producers: z.array(label).min(1).refine(different, 'the producers are all different'),
            plannedProducers: z.array(plannedFamilySchema()).min(1).optional(),
            admissionStep: label,
          }),
        ]),
      ),
    )
    .transform((entries) => Object.fromEntries(entries))
    .optional();
}

/** A `requires.ci` whose keys each hold. */
type CiDeclaration = z.output<ReturnType<typeof ciDeclarationSchema>>;

/** Every aggregate is a required job, and every job it waits for is a leaf: no aggregate of aggregates. */
function aggregatesOverLeafJobs({ jobs, dependencies = {} }: CiDeclaration): boolean {
  return Object.entries(dependencies).every(
    ([name, group]) =>
      jobs.includes(name) && group.producers.every((job) => !Object.hasOwn(dependencies, job)),
  );
}

/** Each planned prefix names its own family alone: no fixed job, no producer and no other prefix starts with it. */
function plannedPrefixesDisjoint({ jobs, dependencies = {} }: CiDeclaration): boolean {
  const groups = Object.values(dependencies);
  const prefixes = groups.flatMap(({ plannedProducers = [] }) =>
    plannedProducers.map(({ prefix }) => prefix),
  );
  const declarations = [...jobs, ...groups.flatMap(({ producers }) => producers), ...prefixes];
  // Each prefix matches its own declaration. A second match exhibits an intersection
  // with a fixed job or with another prefix. Explicit fixed dependencies may be shared.
  return prefixes.every((prefix) => declarations.filter((name) => name.startsWith(prefix)).length === 1);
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
function writtenRequirements(raw: unknown): {
  checks: unknown;
  gate: unknown;
  ci: unknown;
  identity: unknown;
  skills: unknown;
  operators: unknown;
} {
  const { requires, skills, operators } = (raw ?? {}) as {
    requires?: {
      step?: { checks?: unknown } | null;
      gate?: unknown;
      ci?: unknown;
      identity?: unknown;
    } | null;
    skills?: unknown;
    operators?: unknown;
  };
  return {
    checks: requires?.step?.checks,
    gate: requires?.gate,
    ci: requires?.ci,
    identity: requires?.identity,
    skills,
    operators,
  };
}

/**
 * The identity a delivery acts under on the forge (docs/design/journal/213.md): `"operator"`, the credential of the
 * host, of which nothing is required, or the declaration of a GitHub App, by its name alone (no identifier, no key).
 * The name is an operator's text: lower-case letters, digits and hyphens, so that it is inert wherever it is shown.
 * One of the two keys a description may leave out, the skills of the target being the other, each on its own: a key
 * left out is `"operator"`, what a delivery did before the key existed, so that a description written before it
 * keeps its bytes, its SHA-256 and the receipts bound to it; the parse writes `"operator"` there, and every reader of
 * a target finds the key. An application is never inferred: it is declared. A value of any other kind is judged as
 * the declaration, so that a fault names its own key.
 */
function identityRequirement(written: unknown) {
  if (written === undefined || written === 'operator') return z.literal('operator').default('operator');
  const name = z
    .string()
    .regex(
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/,
      'the name of an application is lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen',
    );
  return z.strictObject(
    { app: name },
    {
      error: (issue) =>
        issue.code === 'invalid_type'
          ? 'the identity is "operator" or the declaration of an application'
          : undefined,
    },
  );
}

function different(values: string[]): boolean {
  return new Set(values).size === values.length;
}

/** A check of the Step a description requires, as written: its name alone, or its declaration. */
export type RequiredCheck = string | z.output<ReturnType<typeof checkSchema>>;

const nameOf = (check: RequiredCheck): string => (typeof check === 'string' ? check : check.name);

/**
 * The checks of the Step a description requires (docs/design/journal/280.md): each one its name, or its declaration,
 * the very form of a check of the Step file (name, command, limit), which the planning request copies into the policy.
 * The description is then the one source of the command of the requester's acceptance check. A name alone is what a
 * description wrote before the declaration existed: it keeps its bytes, its SHA-256 and its receipts, and the request
 * refuses it by name before any model runs. Every name is different.
 */
function requiredChecksSchema() {
  return z
    .array(z.union([checkSchema().shape.name, checkSchema()]), { error: neither })
    .min(1)
    .refine((checks) => different(checks.map(nameOf)), 'the checks are all different');
}

/**
 * The checks of the Step that a description the schema accepted requires, as written: `"none"`, or each its name or
 * its declaration. The parse of the description gives their names alone, which is what a delivery and an admission
 * compare; the planning request reads their declarations here.
 */
export function requiredStepChecks(raw: unknown): 'none' | RequiredCheck[] {
  const { checks } = writtenRequirements(raw);
  return requirement(checks, requiredChecksSchema()).parse(checks);
}

function labelSchema() {
  return z.string().regex(/^\P{Cc}+$/u, 'a label is not empty and holds no control character');
}

/** The gate a description of the launcher may declare: its command, an argv. */
function gateDeclaration() {
  const word = z
    .string()
    .regex(/^\P{Cc}+$/u, 'a word of the command is not empty and holds no control character');
  return z.strictObject({ command: z.array(word).min(1) }, { error: neither });
}

/** What `requires.gate` may hold: `"none"`, or the declaration of a gate. */
type GateSchema = z.ZodType<'none' | z.output<ReturnType<typeof gateDeclaration>>>;

/**
 * The schema of a description, with the schema of its gate: the one thing its two readings do not share. `raw` is read
 * only to tell which requirements it writes as `"none"`.
 */
function deliveryTargetSchema(raw: unknown, gate: (written: unknown) => GateSchema) {
  const written = writtenRequirements(raw);
  const refName = refNameSchema();
  const object = z.strictObject({
    description: z.string().min(1),
    repository: repositorySchema(),
    remote: refName,
    destination: refName,
    workPrefix: refName.refine((value) => /[-/]$/.test(value), 'a prefix ends with - or /'),
    pullRequestTitle: labelSchema()
      .refine((value) => value.split('${name}').length === 2, 'the title holds ${name} once')
      .refine((value) => !/[@#`]/.test(value), 'the title holds no @, # nor backtick'),
    trialPrefix: refName.refine((value) => /[-/]$/.test(value), 'a prefix ends with - or /'),
    requires: requiresSchema(written, gate),
    appendOnly: z.array(repositoryPathSchema()),
    skills: skillsSchema(written.skills),
    operators: operatorsSchema(written.operators),
    // Where the changes of a fork are meant for, and what installs the project (target-upstream.ts); each may be left out.
    upstream: upstreamSchema({ repository: repositorySchema(), refName }).optional(),
    prepare: prepareSchema().optional(),
  });
  type Keys = z.output<typeof object>;
  return object
    .pipe(targetRelationships<Keys>())
    .pipe(upstreamRelationships<Keys>(declaredChecks(written.checks)));
}

/** The required checks when each is declared by its command; undefined when there is none, or one named alone. */
function declaredChecks(checks: unknown) {
  return z.array(checkSchema()).safeParse(checks).data;
}

/** The name of a remote or of a branch, or the prefix of one. */
function refNameSchema() {
  return z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
    .refine((value) => !value.includes('..'), 'a name holds no ..');
}

/** The repository on the forge: `<owner>/<name>`. */
function repositorySchema() {
  return z
    .string()
    .regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/)
    .refine(
      (value) => value.split('/').every((segment) => segment !== '.' && segment !== '..'),
      'a segment of the repository is neither . nor ..',
    );
}

/** A path in the repository. */
function repositoryPathSchema() {
  return (
    z
      .string()
      .min(1)
      .refine(
        (value) => !value.startsWith('/') && !value.includes('\\') && !value.includes('..'),
        'a repository path is relative and has no .. nor backslash',
      )
      // A path names a file or a directory, every file under it then counting: written without a final slash.
      .refine((value) => !value.endsWith('/'), 'a path of a file or of a directory does not end with /')
  );
}

/**
 * What a delivery requires before it pushes the work branch. Each key is written: a requirement that is not made says
 * so, `"none"`, and is never left out.
 */
function requiresSchema(
  written: ReturnType<typeof writtenRequirements>,
  gate: (written: unknown) => GateSchema,
) {
  return z.strictObject({
    // The outcome and checks of the Step record that must have held, by the names the Step file gives
    // them. A check is written by its name or by its declaration (`requiredStepChecks`); the parse keeps its name.
    step: z.strictObject({
      outcome: z.enum(['passed', 'any']),
      checks: requirement(
        written.checks,
        requiredChecksSchema().transform((checks) => checks.map(nameOf)),
      ),
    }),
    // The gate: a command of the host, run in the delivered tree, outside any sandbox.
    gate: gate(written.gate),
    ci: requirement(written.ci, ciSchema()),
    // The identity the delivery acts under on the forge: the operator's, or a GitHub App the forge must answer for.
    identity: identityRequirement(written.identity),
  });
}

/**
 * The skills of the target, given to the build as data (docs/design/journal/222.md). Like the identity, and unlike the
 * other requirements, the key may be left out: absent, it reads as `"none"`, so that no description written before it,
 * and no receipt bound to one, is refused. A declaration is always written; a malformed value is refused by its path.
 */
function skillsSchema(written: unknown) {
  return requirement(
    written,
    z.array(skillNameSchema(), { error: neither }).min(1).refine(different, 'the skills are all different'),
  )
    .optional()
    .transform((skills) => skills ?? 'none');
}

/**
 * The operators of the target, by the numeric identifier of their GitHub account (docs/design/journal/336.md): the
 * accounts whose merge of an artifact of a step, and whose approval, the loop believes. A login can be renamed and then
 * taken by another account; an identifier never is. Like the skills, the key may be left out: absent, it reads as
 * `"none"`, so that no description written before it, and no receipt bound to one, is refused; the loop then refuses
 * every decision. A declaration is always written.
 */
function operatorsSchema(written: unknown) {
  return requirement(
    written,
    z
      .array(z.number().int().positive(), { error: neither })
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, 'the operators are all different'),
  )
    .optional()
    .transform((operators) => operators ?? 'none');
}

/** The keys of a description that its relationships read. */
interface TargetBranches {
  readonly trialPrefix: string;
  readonly workPrefix: string;
  readonly destination: string;
  readonly appendOnly: readonly string[];
  readonly requires: { readonly gate: unknown };
}

/** The relationships between keys, judged only on a description whose keys each hold. */
function targetRelationships<Target extends TargetBranches>() {
  return (
    z
      .custom<Target>()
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
      })
  );
}

/** A target description the schema accepted. */
export type DeliveryTarget = z.output<ReturnType<typeof deliveryTargetSchema>>;

/** A description read on the host: it requires no gate, since its schema holds none. */
export type HostDeliveryTarget = DeliveryTarget & { requires: { gate: 'none' } };

type Parsed<Target> = { ok: true; target: Target } | { ok: false; reason: string };

/** Checks a parsed JSON value against a schema; the reason is one line naming each fault. */
function parse(raw: unknown, gate: (written: unknown) => GateSchema): Parsed<DeliveryTarget> {
  const parsed = deliveryTargetSchema(raw, gate).safeParse(raw);
  if (parsed.success) return { ok: true, target: parsed.data };
  const reason = parsed.error.issues.map((issue) => `$.${issue.path.join('.')} ${issue.message}`).join('; ');
  return { ok: false, reason };
}

/**
 * The description the commit of the launcher records: a file the repository of the launcher reviews and commits. It
 * alone may declare a gate command.
 */
export function parseLauncherDeliveryTarget(raw: unknown): Parsed<DeliveryTarget> {
  return parse(raw, (written) => requirement(written, gateDeclaration()));
}

/**
 * A description an operator wrote on the host. Its schema holds no declaration of a gate: whatever the file writes
 * there but `"none"` is refused, `TARGET_GATE_OUTSIDE_LAUNCHER`, so no description read this way requires a gate.
 */
export function parseHostDeliveryTarget(raw: unknown): Parsed<HostDeliveryTarget> {
  const none = z.literal('none', {
    error:
      'TARGET_GATE_OUTSIDE_LAUNCHER: a description read on the host writes "none" for its gate; only the description the launcher commits declares a gate command',
  });
  // The literal is the whole schema of the gate here: an accepted description holds `"none"` there.
  return parse(raw, () => none) as Parsed<HostDeliveryTarget>;
}
