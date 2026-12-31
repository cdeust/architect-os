// The description of the target of a delivery (docs/design/journal/152-la-cible-d-une-livraison.md): what a delivery
// to one repository is told. Its strict schema is in `packages/sandbox/src/launcher-delivery-target.ts`; the file of
// this repository is `tools/deliver/targets/architect-os.json`, read by `infrastructure/launcher-target.ts`.

export interface Target {
  description: string;
  /** `owner/name`: where the runs are read and the pull request is opened. */
  repository: string;
  /** Numeric accounts allowed to publish and merge an intent (journal 336). */
  operators?: readonly number[] | None;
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
    /** The outcome and checks of the Step record that must have held, by the names the Step file gives them. */
    step: { outcome: 'passed' | 'any'; checks: string[] | None };
    gate: GateRequirement | None;
    ci: CiRequirement | None;
    /**
     * The identity the delivery acts under on the forge (docs/design/journal/213.md). Always here: a description
     * that leaves the key out is parsed as `'operator'`. `'operator'` requires nothing:
     * the push and the pull request are those of the credential of the host, and the body says so. An application is
     * checked with the forge before any push, and git then pushes with the token the client of the forge holds.
     */
    identity: IdentityRequirement;
  };
  /** Files that may only grow between the destination the gate judged and the commit; none without a gate. */
  appendOnly: string[];
  /**
   * The skills of the target, `.claude/skills/<name>/SKILL.md` read by the Step at the destination commit and given to
   * its build as data (docs/design/journal/222.md); the delivery reads nothing of them.
   */
  skills: string[] | None;
  /**
   * The repository the changes are meant for, when `repository` is a fork of it (docs/design/journal/510.md). The loop
   * runs in `repository` and writes there alone; absent, a change stays in `repository`.
   */
  upstream?: Upstream | undefined;
  /** What installs the project before its checks; absent, the project is a Node one, installed from its lockfile. */
  prepare?: Preparation | undefined;
}

/** The repository of a maintainer, and the commit prepared for it. */
export interface Upstream {
  /** `owner/name`: another owner than the target's. */
  readonly repository: string;
  /** The branch a change is asked on. */
  readonly branch: string;
  /** Author and committer of the commit prepared for the maintainer. */
  readonly author: Author;
}

export interface Author {
  readonly name: string;
  readonly email: string;
}

/** Commands a job without any secret plays in the checkout of the target, and the one folder they fill. */
export interface Preparation {
  /** An absolute path, outside every checkout: the checks name its programs by it. */
  readonly environment: string;
  /** Each an argv, in their order. */
  readonly commands: readonly (readonly string[])[];
}

/** `'operator'`, or a GitHub App by its name: the forge then answers for the account `<app>[bot]`. */
export type IdentityRequirement = 'operator' | { app: string };

/** A requirement the description does not make. */
export type None = 'none';

/**
 * The gate as an argv, started in the delivery worktree, on the host and outside any sandbox: only a description the
 * launcher commits declares one (`TARGET_GATE_OUTSIDE_LAUNCHER`).
 */
export interface GateRequirement {
  command: string[];
}

/** The workflow a push of the trial branch starts, the jobs that must be green for the commit. */
export interface CiRequirement {
  workflow: string;
  jobs: string[];
  /**
   * Required aggregate jobs, their upstream jobs, and the first step which checks their results. `plannedProducers`
   * names the families of upstream jobs whose number the run itself decides (the divisions of the gate, planned from
   * the commit): `<prefix><number><suffix>` for the numbers 1 to n and each suffix. The namespace of a family is
   * disjoint from every fixed name and from every other family. Delivery takes the jobs present in the run; the
   * aggregate derives their plan again.
   */
  dependencies?: Record<string, JobDependency>;
}

export interface JobDependency {
  producers: string[];
  plannedProducers?: PlannedFamily[];
  admissionStep: string;
}

export interface PlannedFamily {
  prefix: string;
  suffixes: string[];
}
