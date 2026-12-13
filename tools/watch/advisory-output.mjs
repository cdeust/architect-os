import { appendFileSync } from 'node:fs';
import { collectAdvisoryReceipt, readAdvisoryReceipt } from './src/application/advisory-observation.ts';

const MARKER = '\nARCHITECT_OS_AUDIT_EXIT=';
const LIMIT = 1024 * 1024;
const TAIL = 64;

/** One stream from the already existing audit invocation followed by its status, appended by the runner step. */
export async function publishObservation(chunks, host) {
  let total = 0,
    tail = Buffer.alloc(0);
  const parts = [];
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    tail = Buffer.concat([tail, piece.subarray(-TAIL)]).subarray(-TAIL);
    if (total <= LIMIT + TAIL) parts.push(piece);
    else parts.length = 0;
  }
  const last = tail.toString('latin1');
  const frame = /\nARCHITECT_OS_AUDIT_EXIT=(0|[1-9][0-9]{0,2})\n$/.exec(last);
  if (!frame || !last.endsWith(frame[0]) || Number(frame[1]) > 255) {
    host.log('advisories: process status unavailable');
    return 2;
  }
  const status = Number(frame[1]);
  const { run, attempt, workflowRef, repository, job, trigger } = host;
  const workflow = repository + '/.github/workflows/watch.yml@';
  const scope =
    typeof repository === 'string' &&
    /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repository) &&
    typeof workflowRef === 'string' &&
    workflowRef.startsWith(workflow) &&
    /^refs\/(?:heads|tags)\/.+$/.test(workflowRef.slice(workflow.length)) &&
    job === 'advisories' &&
    (trigger === 'schedule' || trigger === 'workflow_dispatch');
  if (!scope) {
    host.log('advisories: hosted observation scope unavailable');
    return status;
  }

  let report;
  const reportBytes = total - Buffer.byteLength(MARKER + frame[1] + '\n');
  if (reportBytes <= LIMIT) {
    try {
      const bytes = Buffer.concat(parts).subarray(0, reportBytes);
      report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {}
  }
  const context = { run, attempt };
  try {
    const receipt = await collectAdvisoryReceipt(
      { observeOnce: async () => ({ kind: 'exited', status, report }) },
      context,
    );
    const finding = readAdvisoryReceipt(receipt, context);
    if (finding === 'confirmed') {
      const { moderate, high, critical } = report.metadata.vulnerabilities;
      host.log(
        `advisories: confirmed (moderate=${moderate}, high=${high}, critical=${critical}); in an approved checkout at the run commit, run npm audit --audit-level=moderate to identify the packages. Registry data may change.`,
      );
    } else {
      host.log(
        finding === 'unavailable'
          ? 'advisories: unavailable; inspect the original job status and its diagnostics, not the dependency versions'
          : 'advisories: clear',
      );
    }
    const observation = JSON.stringify({
      workflow: 'watch.yml',
      job: 'advisories',
      observedUtcDay: host.now().toISOString().slice(0, 10),
      receipt,
    });
    try {
      host.emit('advisory_observation', observation);
    } catch {
      host.log('advisories: observation output channel unavailable');
    }
  } catch {
    host.log('advisories: hosted observation unavailable');
  }
  return status;
}

if (import.meta.main) {
  const env = process.env;
  const emit = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n', 'utf8');
  process.exitCode = await publishObservation(process.stdin, {
    workflowRef: env.GITHUB_WORKFLOW_REF,
    repository: env.GITHUB_REPOSITORY,
    job: env.GITHUB_JOB,
    trigger: env.GITHUB_EVENT_NAME,
    run: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
    emit,
    now: () => new Date(),
    log: (msg) => process.stderr.write(msg + '\n'),
  });
}
