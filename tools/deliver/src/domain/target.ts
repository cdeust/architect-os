// The description of the target of a delivery (docs/design/journal/152-la-cible-d-une-livraison.md): what a delivery
// to one repository is told. Its strict schema is in `packages/sandbox/src/delivery-target.ts`, behind `ParseTarget`;
// the file of this repository is `tools/deliver/targets/architect-os.json`.

export interface Target {
  description: string;
  /** `owner/name`: where the runs are read and the pull request is opened. */
  repository: string;
  /** The name the checkout gives the remote of that repository. */
  remote: string;
  /**
   * The branch a delivery asks to change, by a pull request: never pushed by the delivery (since 26 November 2026 the
   * ruleset of this repository refuses any push outside a pull request).
   */
  destination: string;
  /** The work branch of a delivery is this prefix and its name: the head of its pull request. */
  workPrefix: string;
  /** The title of the pull request: `${name}` is replaced by the name of the delivery, once. */
  pullRequestTitle: string;
  trialPrefix: string;
  /**
   * What a delivery requires before it pushes the work branch. Each requirement is written: one the description does
   * not make is `'none'`, never left out, and the delivery says so in its entry and in the body of its pull request.
   */
  requires: {
    /** The checks of the Step record that must have passed, by the names the Step file gives them. */
    step: { checks: string[] | None };
    gate: GateRequirement | None;
    ci: CiRequirement | None;
  };
  /** Files that may only grow between the destination the gate judged and the commit; none without a gate. */
  appendOnly: string[];
}

/** A requirement the description does not make. */
export type None = 'none';

/**
 * The gate as an argv, started in the delivery worktree, on the host and outside any sandbox: only a description the
 * launcher commits declares one (`TARGET_GATE_OUTSIDE_LAUNCHER`).
 */
export interface GateRequirement {
  command: string[];
}

/** The workflow a push of the trial branch starts, the jobs that must be green for the commit, and how long it is asked. */
export interface CiRequirement {
  workflow: string;
  jobs: string[];
  /**
   * Required aggregate jobs, their upstream jobs, and the first step which checks their results. `plannedProducers`
   * names a family of upstream jobs whose number the run itself decides (the mutation lanes of the gate, planned from
   * the commit): `<prefix><lane><suffix>` for the lanes 1 to n and each suffix. Its namespace is disjoint from every
   * fixed name and other family. Delivery takes the lanes present in the run. The aggregate derives their plan again.
   */
  dependencies?: Record<string, JobDependency>;
  /** How many times a job left without a runner is run again. */
  attempts: number;
  /** How many times the run is asked for, `pollSeconds` of the command apart. */
  polls: number;
}

export interface JobDependency {
  producers: string[];
  plannedProducers?: { prefix: string; suffixes: string[] };
  admissionStep: string;
}

/**
 * Checks a parsed JSON value against the schema of a target; the reason is one line naming each fault. `provenance`
 * says where the description was read: in the commit of the launcher, or in a file an operator wrote on the host.
 */
export type ParseTarget = (
  raw: unknown,
  provenance: 'launcher' | 'host',
) => { ok: true; target: Target } | { ok: false; reason: string };
