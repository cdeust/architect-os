import assert from 'node:assert/strict';
import { responsesClient } from '../../src/native-specimen-evidence.js';
import {
  type Cohort,
  manifestName,
  qualificationManifest,
  qualificationSlots,
  sourceName,
  VerifiedQualification,
} from '../../src/openai-qualification.js';
import { specimenSources } from '../../src/specimen-tool.js';
import { sha256 } from '../../src/step-record.js';

export const cohort = { run_id: 192, run_attempt: 1, launcher_sha: 'a'.repeat(40) } as const;
export interface QualifiedEvidence {
  files: Map<string, string>;
  qualification: VerifiedQualification;
  transport: typeof fetch;
}

/** Separate the operator's files from the two public GitHub replies so either can change alone. */
export function qualificationFixture(
  records: Map<string, string>,
  client = responsesClient(specimenSources().readLauncher).sha256,
  dispatch: Cohort = cohort,
  artifactId = 384,
) {
  const slots = Object.fromEntries(
    [...records.values()].map((raw, i) => [qualificationSlots[i], sha256(raw)]),
  );
  const text = qualificationManifest(dispatch, slots);
  const manifest = manifestName(client, dispatch.run_id);
  const source = sourceName(client);
  const pin = { id: artifactId, digest: 'sha256:' + 'b'.repeat(64) };
  const line = JSON.stringify({ run_id: dispatch.run_id, ...pin }) + '\n';
  const files = new Map(records).set(manifest, text).set(source, line);
  const repo = 'cdeust/architect-os';
  const run = {
    id: dispatch.run_id,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'workflow_dispatch',
    path: '.github/workflows/openai-qualification.yml',
    repository: { id: 1, full_name: repo },
    head_repository: { id: 1, full_name: repo },
    head_branch: 'main',
    head_sha: dispatch.launcher_sha,
    actor: { login: 'cdeust' },
    triggering_actor: { login: 'cdeust' },
  };
  const artifact = {
    ...pin,
    name: 'openai-specimens-' + dispatch.run_id + '-1-' + sha256(text),
    expired: false,
    workflow_run: {
      id: dispatch.run_id,
      repository_id: 1,
      head_repository_id: 1,
      head_branch: 'main',
      head_sha: dispatch.launcher_sha,
    },
  };
  const calls: string[] = [];
  const transport: typeof fetch = async (url, init) => {
    const root = 'https://api.github.com/repos/cdeust/architect-os/actions/';
    assert.equal(init?.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    });
    calls.push(String(url));
    if (url === root + 'runs/' + dispatch.run_id) return Response.json(run);
    if (url === root + 'artifacts/' + artifactId) return Response.json(artifact);
    throw Error('unexpected GitHub request');
  };
  const verify = async (io = transport): Promise<QualifiedEvidence> => ({
    files,
    qualification: await VerifiedQualification.fromGitHub(
      { readEvidence: (file) => files.get(file) },
      client,
      io,
    ),
    transport: io,
  });
  return { files, manifest, source, run, artifact, slots, calls, verify, transport };
}
