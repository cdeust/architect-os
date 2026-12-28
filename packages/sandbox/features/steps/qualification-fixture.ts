import assert from 'node:assert/strict';
import { responsesClient } from '../../src/native-specimen-evidence.js';
import {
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
) {
  const slots = Object.fromEntries(
    [...records.values()].map((raw, i) => [qualificationSlots[i], sha256(raw)]),
  );
  const text = qualificationManifest(cohort, slots);
  const manifest = manifestName(client);
  const source = sourceName(client);
  const pin = { id: 384, digest: 'sha256:' + 'b'.repeat(64) };
  const files = new Map(records).set(manifest, text).set(source, JSON.stringify(pin));
  const repo = 'cdeust/architect-os';
  const run = {
    id: cohort.run_id,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'workflow_dispatch',
    path: '.github/workflows/openai-qualification.yml',
    repository: { id: 1, full_name: repo },
    head_repository: { id: 1, full_name: repo },
    head_branch: 'main',
    head_sha: cohort.launcher_sha,
    actor: { login: 'cdeust' },
    triggering_actor: { login: 'cdeust' },
  };
  const artifact = {
    ...pin,
    name: 'openai-specimens-192-1-' + sha256(text),
    expired: false,
    workflow_run: {
      id: cohort.run_id,
      repository_id: 1,
      head_repository_id: 1,
      head_branch: 'main',
      head_sha: cohort.launcher_sha,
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
    if (url === root + 'runs/192') return Response.json(run);
    if (url === root + 'artifacts/384') return Response.json(artifact);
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
  return { files, manifest, source, run, artifact, slots, calls, verify };
}
