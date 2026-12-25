import { z } from 'zod';
import type { GateBase } from '../domain/count.js';
import type { Job } from '../domain/layout.js';
import type { ReadFailure } from '../domain/violation.js';
import { parseJson } from './json.js';

/** The descriptive configuration, relative to the repository root. */
export const CONFIG_PATH = 'tools/test-gate/gate.json';

const Glob = z.string().min(1);
const FileSet = z.strictObject({ include: z.array(Glob).min(1), exclude: z.array(Glob) });
const Path = z.string().min(1);
const ReportPath = Path.pipe(z.string().startsWith('reports/'));

/** Schema of tools/test-gate/gate.json, the descriptive configuration of the gate. */
export const GateConfigSchema = z.strictObject({
  production: FileSet,
  features: FileSet,
  jobs: z.record(Glob, z.strictObject({ features: z.array(Glob).min(1), mutation: z.boolean() })),
  /**
   * The destination the gate judges the head against, as the local repository knows it: the reference whose commit is
   * the first parent of the merge GitHub would build (src/domain/destination.ts). A remote-tracking reference only.
   */
  destination: z
    .string()
    .regex(/^refs\/remotes\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/)
    .refine(
      (value) => !value.includes('..') && !value.endsWith('/') && !value.endsWith('.lock'),
      'a reference name',
    ),
  /** The mutation debt registry (rule 6), relative to the repository root. */
  debt: Path,
  /**
   * Rule 8 (src/domain/sealed.ts): files, or directories and every file under them, whose files the first parent
   * records are never changed, renamed nor removed; new files are accepted. Paths of the repository, from its root.
   */
  sealed: z
    .array(
      Path.refine(
        (path) => !path.startsWith('/') && !path.endsWith('/'),
        'a path without a slash at either end',
      ),
    )
    .optional(),
  /** Rule 7: the module whose mutants have a known status, and the status of every mutant of each function. */
  canary: z
    .strictObject({
      file: Path,
      functions: z.record(z.string().min(1), z.enum(['Killed', 'Survived', 'NoCoverage'])),
    })
    .optional(),
  /**
   * The runs that judge the mutants: `cucumber-js --profile <profile>` in the root on the scenarios of each, their
   * reports under `work` (mutant-judge.ts).
   */
  mutants: z.strictObject({ profile: z.string().min(1), work: ReportPath }).optional(),
  reports: z.strictObject({
    cucumber: ReportPath,
    mutation: ReportPath,
    base: ReportPath,
    plan: ReportPath,
    report: ReportPath,
    baseOut: ReportPath,
  }),
});

export type GateConfig = z.infer<typeof GateConfigSchema>;

/** Schema of gate-base.json (written by the gate, read back from the artifact of the last green main run). */
export const GateBaseSchema = z.strictObject({
  job: z.string().min(1),
  sha: z.string().min(1),
  count: z.number().int().nonnegative(),
  pickles: z.array(z.string()),
});

export function parseGateConfig(text: string): GateConfig | ReadFailure {
  return parseJson(GateConfigSchema, text);
}

export function parseGateBase(text: string): GateBase | ReadFailure {
  return parseJson(GateBaseSchema, text);
}

/** The named job, or null when gate.json does not declare it. */
export function jobOf(config: GateConfig, name: string): Job | null {
  const job = config.jobs[name];
  return job === undefined ? null : { name, ...job };
}
