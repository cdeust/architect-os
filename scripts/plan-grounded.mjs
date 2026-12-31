import './require-run.mjs';
import { hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readPlanningPolicy, requireLocalDocker } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { readBoundedFile, readPrivateText } from '@architect-os/sandbox/private-text';
import { insideOrUnreadable } from '../packages/sandbox/dist/src/planning-target.js';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { planSpecCommand } from '../tools/define/src/plan-spec-command.ts';
import { productionCodeGraph } from '../tools/plan/src/main.ts';
import { specificationPage, planPage } from '../tools/plan/src/local-pages.ts';
import { observeCommit } from './hosted-grounding.mjs';

const launcher = resolve(import.meta.dirname, '..');
const invalid = 'SPEC_GROUNDING_INVALID';

function checkProducer(root, bundle) {
  try {
    if (bundle !== producer.files['mcp-server/index.js'].sha256) throw Error();
    for (const [file, pin] of Object.entries(producer.files)) {
      const path = join(root, file);
      if (realpathSync(path) !== path) throw Error();
      const bytes = readBoundedFile(path, pin.bytes, invalid, (stat) => stat.size === pin.bytes);
      if (hash('sha256', bytes) !== pin.sha256) throw Error();
    }
  } catch {
    throw Error('SPEC_PRODUCER_MISMATCH');
  }
}

// npm --prefix runs in the trusted launcher. INIT_CWD is the worktree chosen by the operator.
export function workstationGrounding(binary, policyFile, cwd) {
  return (config, specRoot) => {
    const target = config.policy_source;
    if (!target || !config.intent_source || !config.prd_context) throw Error('SPEC_DEFINE_INPUT_REQUIRED');
    if (config.drafter.route.provider === 'openai') {
      try {
        requireLocalDocker(process.env.ARCHITECT_OS_RUNTIME_ROOT);
      } catch (error) {
        if (error.message === 'ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED')
          throw Error('SPEC_LOCAL_DOCKER_PLATFORM_UNSUPPORTED');
        if (error.message === 'ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED')
          throw Error('SPEC_LOCAL_DOCKER_IMAGE_REQUIRED');
        throw Error('SPEC_LOCAL_DOCKER_REQUIRED');
      }
    }
    const root = realpathSync.native(cwd);
    const git = (...args) =>
      hostGit('grounding', root, ['rev-parse', ...args], machineIndependentGitEnvironment(), 60_000)
        .toString()
        .trim();
    if (target.worktree !== root || git('--show-toplevel') !== root)
      throw Error('SPEC_GROUNDING_WORKTREE_MISMATCH');
    if (
      ![launcher, specRoot, binary, policyFile, config.intent_source.path].every(
        (file) => isAbsolute(file) && !insideOrUnreadable(file, root),
      )
    )
      throw Error('SPEC_GROUNDING_SOURCE_UNSAFE');
    const commit = git('HEAD');
    const readPolicy = () => readPrivateText(policyFile, process.getuid(), invalid);
    const source = readPolicy();
    const policy = JSON.parse(source);
    const check = () => {
      checkProducer(specRoot, config.bundle_sha256);
      if (git('HEAD') !== commit) throw Error('SPEC_GROUNDING_CHANGED');
      if (
        readPolicy() !== source ||
        !isDeepStrictEqual(readPlanningPolicy(target.path, root).proof, target.proof)
      )
        throw Error('SPEC_POLICY_CHANGED');
    };
    check();
    return {
      policy,
      pages: { specificationPage, planPage },
      check,
      async observe(feature) {
        const graph = await productionCodeGraph(
          binary,
          join(launcher, 'tools/runtime/codebase-pins'),
          launcher,
        );
        const packet = await observeCommit(root, dirname(policyFile), commit, graph, () => feature);
        if (packet.commit !== commit || packet.tree !== git('HEAD^{tree}'))
          throw Error('SPEC_GROUNDING_CHANGED');
        return packet;
      },
    };
  };
}

if (import.meta.main) {
  const [session, specRoot, request, binary, policy, ...extra] = process.argv.slice(2);
  if (!session || !specRoot || !request || !binary || !policy || extra.length || !process.env.INIT_CWD) {
    console.error(
      'usage: plan:grounded <session> <spec-root> <request.json> <codebase-binary> <policy.json>',
    );
    process.exitCode = 2;
  } else {
    process.exitCode = await planSpecCommand(
      {
        argv: [...process.argv.slice(0, 2), 'start', session, specRoot, request],
        execPath: process.execPath,
        stdin: process.stdin,
        stdout: process.stdout,
        stderr: process.stderr,
      },
      workstationGrounding(binary, policy, process.env.INIT_CWD),
    );
  }
}
