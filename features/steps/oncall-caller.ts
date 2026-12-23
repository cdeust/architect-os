import assert from 'node:assert/strict';
import { PULL_REQUEST_CALL, RELEASE_CALL } from './bands-caller.js';
import { RELEASE_TRY_CALL } from './release-rules.js';

/** Who may speak in the thread of an incident, and what follows (docs/design/journal/423.md); and the broken copies. */

interface Job {
  name?: string;
  if?: string;
  needs?: string | string[];
  permissions?: unknown;
  outputs?: Record<string, string>;
  uses?: string;
  with?: Record<string, unknown>;
  secrets?: unknown;
}
interface Document {
  on: Record<string, unknown>;
  concurrency?: unknown;
  permissions?: unknown;
  jobs: Record<string, Job>;
}
export const LIVE = 'live.yml';
export const ONCALL = 'oncall.yml';
const REPOSITORY = "github.repository == 'cdeust/architect-os'";
/** One line of each job: what it waits for, when it runs, what its token may do. */
const shapeOf = (jobs: Record<string, Job>) =>
  Object.fromEntries(
    Object.entries(jobs).map(([id, job]) => [id, [[job.needs ?? []].flat(), job.if, job.permissions]]),
  );
const read = (...more: string[]) => Object.fromEntries(['contents', ...more].map((name) => [name, 'read']));

/** The trial of the live version: from main alone, by its schedule or by hand; the model is asked only about news. */
export function checkLiveCaller(doc: Document, main: string): void {
  assert.deepEqual(Object.keys(doc.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(doc.on['workflow_dispatch'], null, 'a run by hand takes no input');
  assert.deepEqual(doc.concurrency, { group: 'live', 'cancel-in-progress': false });
  assert.deepEqual(doc.permissions, {});
  assert.deepEqual(shapeOf(doc.jobs), {
    rules: [[], main, read()],
    read: [[], main, read()],
    try: [['read'], "needs.read.outputs.tag != ''", read()],
    judge: [['read', 'try'], "!cancelled() && needs.read.outputs.tag != ''", read('actions', 'issues')],
    diagnose: [['read', 'judge'], "!cancelled() && needs.judge.outputs.news == 'true'", read('actions')],
    report: [
      ['read', 'judge'],
      "!cancelled() && needs.judge.outputs.state != ''",
      { ...read(), issues: 'write' },
    ],
    explain: [
      ['read', 'judge', 'diagnose', 'report'],
      "!cancelled() && needs.judge.outputs.news == 'true'",
      { ...read('actions'), issues: 'write' },
    ],
  });
  const { uses, with: input } = doc.jobs['try']!;
  assert.deepEqual([uses, input], [RELEASE_TRY_CALL, { versions: '${{ needs.read.outputs.versions }}' }]);
}

const DECISION = [
  `${REPOSITORY} && github.event_name == 'issue_comment'`,
  '&& github.event.comment.user.login == github.repository_owner',
  "&& startsWith(github.event.comment.body, '/rollback')",
  "&& contains(github.event.issue.labels.*.name, 'incident')",
].join(' ');
const SETTLED = [
  `${REPOSITORY} && github.event_name == 'issues'`,
  "&& github.event.issue.state_reason == 'completed'",
  '&& github.event.sender.login == github.repository_owner',
  "&& github.event.issue.user.login == 'github-actions[bot]'",
  "&& contains(github.event.issue.labels.*.name, 'incident')",
].join(' ');

/**
 * The thread of an incident. Anyone may comment on a public repository, so both entries name the owner. The job of the
 * model writes nothing; the delivery key goes to the delivery workflow alone, for the branch the script made.
 */
export function checkOncallCaller(doc: Document, secret: Record<string, string>): void {
  assert.deepEqual(doc.on, { issue_comment: { types: ['created'] }, issues: { types: ['closed'] } });
  // GitHub drops the run that waits when a third one comes: a decision would be lost without a word.
  assert.equal(doc.concurrency, undefined, 'a decision may be dropped by the queue');
  assert.deepEqual(doc.permissions, {});
  assert.deepEqual(shapeOf(doc.jobs), {
    decide: [[], DECISION, read('issues')],
    rollback: [['decide'], undefined, { contents: 'write', deployments: 'write', actions: 'read' }],
    confirm: [
      ['decide', 'rollback'],
      "!cancelled() && needs.decide.result != 'skipped'",
      { contents: 'read', issues: 'write' },
    ],
    draft: [[], SETTLED, read('issues')],
    learn: [['draft'], undefined, { contents: 'write', issues: 'read' }],
    propose: [['learn'], "needs.learn.outputs.branch != ''", {}],
  });
  const { rollback, propose } = doc.jobs;
  assert.deepEqual(
    [rollback!.uses, rollback!.with],
    [
      RELEASE_CALL,
      {
        operation: 'rollback',
        environment: 'production',
        suspect: '',
        from: '${{ needs.decide.outputs.before }}',
      },
    ],
  );
  const { uses, with: input, secrets } = propose!;
  assert.deepEqual([uses, secrets], [PULL_REQUEST_CALL, secret]);
  assert.deepEqual(input, {
    branch: '${{ needs.learn.outputs.branch }}',
    head_sha: '${{ needs.learn.outputs.head }}',
    title: '${{ needs.learn.outputs.title }}',
    body: '${{ needs.learn.outputs.body }}',
    draft: false,
  });
  delete propose!.secrets;
}

const at = (yaml: string, find: string, replace: string): string => {
  assert.ok(yaml.includes(find), `the committed file no longer has: ${find}`);
  return yaml.replace(find, () => replace);
};
export const ONCALL_BREAKS: Record<string, (yaml: string) => string> = {
  'that tries the live version from another branch': (yaml) =>
    at(yaml, " && github.ref == 'refs/heads/main'", ''),
  'that asks the model about a failure already said': (yaml) =>
    at(yaml, " && needs.judge.outputs.news == 'true'", ''),
  'whose session may write in the thread': (yaml) =>
    at(
      yaml,
      '    permissions:\n      contents: read\n      actions: read # the logs',
      '    permissions: write-all # the logs',
    ),
  'that tells of a failure once the model answered': (yaml) =>
    at(
      yaml,
      '    needs: [read, judge]\n    if: "!cancelled() && needs.judge.outputs.state',
      '    needs: [read, judge, diagnose]\n    if: "!cancelled() && needs.judge.outputs.state',
    ),
  'that opens the incident twice': (yaml) => at(yaml, '  cancel-in-progress: false\n', ''),
  'that carries out the decision of anyone': (yaml) =>
    at(yaml, '      && github.event.comment.user.login == github.repository_owner\n', ''),
  'that reads a decision in any issue': (yaml) =>
    at(yaml, "\n      && contains(github.event.issue.labels.*.name, 'incident')", ''),
  'that deploys on a decision to go back': (yaml) =>
    at(yaml, '      operation: rollback\n', '      operation: deploy\n'),
  'that goes back from a version the owner did not name': (yaml) =>
    at(yaml, 'from: ${{ needs.decide.outputs.before }}', "from: ''"),
  'that leaves a refused decision without an answer': (yaml) =>
    at(yaml, "needs.decide.result != 'skipped'", "needs.decide.result == 'success'"),
  'that may drop a decision': (yaml) =>
    at(yaml, '\npermissions: {}\n', '\npermissions: {}\nconcurrency: oncall\n'),
  'that learns from an incident anyone closed': (yaml) =>
    at(yaml, '      && github.event.sender.login == github.repository_owner\n', ''),
  'that learns from an issue anyone opened': (yaml) =>
    at(yaml, "      && github.event.issue.user.login == 'github-actions[bot]'\n", ''),
  'that proposes a text of the model as the title': (yaml) =>
    at(yaml, 'title: ${{ needs.learn.outputs.title }}', 'title: ${{ needs.draft.outputs.lesson }}'),
};
