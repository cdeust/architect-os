// One target validator for the request, start/resume and admission. No gate leaves the parser.
import { readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { PKG } from './code-tool.js';
import {
  parseDeliveryTarget,
  parseLauncherTargetForAdmission,
  requiredStepChecks,
  type RequiredCheck,
} from './delivery-target.js';
import { closedGitOptions, machineIndependentGitEnvironment } from './git-closed.js';
import { within } from './place-identity.js';
import { skillSnapshot } from './git-destination-tree.js';

const LAUNCHER_TARGET_RELATIVE = 'tools/deliver/targets/architect-os.json';

/**
 * Le checkout du lanceur dont `launcherRoot` est le `packages/sandbox`, son chemin réel rendu par le système (la casse
 * du disque comprise) : lève s'il n'existe pas.
 */
export const launcherCheckout = (launcherRoot: string) =>
  realpathSync.native(resolve(launcherRoot, '..', '..'));

export function committedLauncherTarget(
  launcherRoot: string = PKG,
): { path: string; bytes: Buffer } | undefined {
  try {
    const checkout = launcherCheckout(launcherRoot);
    const path = join(checkout, LAUNCHER_TARGET_RELATIVE);
    if (realpathSync.native(path) !== path) return undefined;
    const disk = readFileSync(path);
    const result = spawnSync(
      'git',
      [...closedGitOptions(), 'cat-file', 'blob', `HEAD:${LAUNCHER_TARGET_RELATIVE}`],
      { cwd: checkout, env: machineIndependentGitEnvironment() },
    );
    return disk.equals(result.stdout) ? { path, bytes: result.stdout } : undefined;
  } catch {
    // Missing checkout or target file on disk: no committed launcher target.
  }
  return undefined;
}

/**
 * `place` est dans le worktree `root`, jugé par identité (`within`) ; un lieu que le système ne lit pas y est tenu :
 * l'appelant refuse. Une chaîne ne dit pas où est un lieu (un lien de firmware de macOS donne deux chemins réels au même
 * répertoire, journal §172, décision 5).
 */
export function insideOrUnreadable(place: string, root: string): boolean {
  try {
    return within(place, root);
  } catch {
    return true;
  }
}

export function targetDescription(
  targetPath: string,
  worktreeRoot: string,
  launcherTarget: (() => { readonly path: string; readonly bytes: Buffer } | undefined) | undefined,
  refuse: (code: string) => never,
) {
  if (!isAbsolute(targetPath)) return refuse('ADMIT_TARGET_INVALID');
  let realTarget: string;
  try {
    realTarget = realpathSync.native(targetPath);
  } catch {
    return refuse('ADMIT_TARGET_INVALID');
  }
  if (insideOrUnreadable(realTarget, worktreeRoot)) {
    return refuse('ADMIT_TARGET_INSIDE_WORKTREE');
  }
  let read: { bytes: Buffer; raw: unknown } | undefined;
  try {
    const bytes = readFileSync(realTarget);
    read = { bytes, raw: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    // Unreadable, non-UTF-8, or non-JSON target file.
  }
  if (!read) return refuse('ADMIT_TARGET_INVALID');
  const { bytes, raw } = read;
  const launcher = launcherTarget?.();
  const isLauncherTarget =
    launcher !== undefined && realTarget === launcher.path && bytes.equals(launcher.bytes);
  const parsed = isLauncherTarget
    ? parseLauncherTargetForAdmission(raw)
    : (() => {
        const hostParsed = parseDeliveryTarget(raw);
        if (!hostParsed.ok) return hostParsed;
        return {
          ok: true as const,
          target: {
            repository: hostParsed.target.repository,
            destination: hostParsed.target.destination,
            checks: hostParsed.target.requires.step.checks,
          },
        };
      })();
  if (!parsed.ok) return refuse('ADMIT_TARGET_INVALID');
  const { repository, destination, checks } = parsed.target;
  return {
    checks,
    // The same accepted bytes, read for the declarations of the checks the description requires (journal §280).
    required: requiredStepChecks(raw),
    // Whether a gate stands for the acceptance of the change. Only the launcher's own target may declare one: the
    // reading on the host has already refused any other value than "none" (TARGET_GATE_OUTSIDE_LAUNCHER). The reading of
    // the launcher's target never returns its gate, so the accepted bytes say whether there is one.
    gated: (raw as { requires: { gate: unknown } }).requires.gate !== 'none',
    // Bound a later local stability check to the very bytes read here, without expanding the sealed target.
    targetBytes: bytes.byteLength,
    target: {
      path: realTarget,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      repository,
      destination,
    },
  };
}

// Resolve only declared skills, from a single destination commit. Paths stay with the host.
function planningPolicy(target: ReturnType<typeof targetDescription>['target'], worktree: string) {
  const { proof, snapshot } = skillSnapshot(() => worktree, target);
  if (!proof) return { proof: { target_sha256: target.sha256, skills: 'none' as const } };
  if (snapshot.skills.some(({ text }) => !text.trim())) throw Error('SPEC_POLICY_SOURCE_INVALID');
  // Lower bound on the compact invocation. Spec measures each actual prompt with its own instructions.
  if (JSON.stringify({ prompt: JSON.stringify({ policy_skills: snapshot }) }).length > 50_000)
    throw Error('SPEC_POLICY_TOO_LARGE');
  return { proof, snapshot };
}

/**
 * What a planning request takes from one reading of the target (docs/design/journal/280.md): the source of its policy,
 * as `readPlanningPolicy` gives it, and the checks of the Step the target requires, split into the declarations the
 * request copies into the policy and the names it finds alone, which it refuses before any model runs. The launcher's
 * committed target is read from the checkout of this package (`committedLauncherTarget`); a scenario names a launcher
 * checkout of its own, as it does for `AdmissionHost.launcherTarget`.
 */
export function readPlanningTarget(
  path: string,
  worktree: string,
  launcherTarget: () =>
    { readonly path: string; readonly bytes: Buffer } | undefined = committedLauncherTarget,
) {
  if (!isAbsolute(worktree)) throw Error('SPEC_POLICY_SOURCE_INVALID');
  const { target, required, gated } = targetDescription(path, worktree, launcherTarget, () => {
    throw Error('SPEC_POLICY_SOURCE_INVALID');
  });
  const written: readonly RequiredCheck[] = required === 'none' ? [] : required;
  return {
    policy: planningPolicy(target, worktree),
    gated,
    checks: {
      declared: written.flatMap((check) => (typeof check === 'string' ? [] : [check])),
      undeclared: written.flatMap((check) => (typeof check === 'string' ? [check] : [])),
    },
  };
}

export function readPlanningPolicy(path: string, worktree: string) {
  return readPlanningTarget(path, worktree).policy;
}
