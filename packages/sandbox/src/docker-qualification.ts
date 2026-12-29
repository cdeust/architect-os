/** Private counterpart of a Docker observation. A Git file by itself cannot authorize a Step. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { machineIndependentGitEnvironment } from './git-closed.js';
import type { DockerContext } from './native-specimen-evidence.js';
import { readPrivateText } from './private-text.js';
import { dockerHostPolicy } from './sbx-step.js';
import { privateStateDirectory } from './state-journal.js';
import { sha256 } from './step-record.js';
import { hostGit } from './tree-fingerprint.js';

export const dockerWitnessRefusal = 'NATIVE_SPECIMEN_WITNESS';

export function dockerQualificationContext(root: string, runtime: string): DockerContext {
  // Use the same Git deadline and closed environment as committedTree.
  const commit = hostGit(
    'Docker qualification',
    root,
    ['rev-parse', 'HEAD'],
    machineIndependentGitEnvironment(),
    60_000,
  );
  return { launcher_commit: commit.toString().trim(), host_policy_sha256: dockerHostPolicy(runtime) };
}

function witnessPath(runtime: string, slot: string) {
  return join(privateStateDirectory(runtime, ['sbx', 'docker-observations']), sha256(slot));
}

export function retainDockerObservation(runtime: string, slot: string, raw: string) {
  writeFileSync(witnessPath(runtime, slot), sha256(raw), { flag: 'wx', mode: 0o600 });
}

export type DockerWitness = (context: DockerContext, slot: string, raw: string) => boolean;

/** Recheck the same host's policy and the exact bytes kept before publication. */
export function dockerWitness(runtime: string): DockerWitness {
  return (context, slot, raw) => {
    try {
      return (
        context.host_policy_sha256 === dockerHostPolicy(runtime) &&
        readPrivateText(witnessPath(runtime, slot), process.getuid!(), dockerWitnessRefusal) === sha256(raw)
      );
    } catch {
      return false;
    }
  };
}
