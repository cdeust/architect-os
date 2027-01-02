// The human-readable pages go to the same repository as the final delivery.
// The delivery target, operators and App come from the trusted launcher. No CLI reviewer, URL or decision.
import { hash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { unseenCharacters } from '@architect-os/contracts';
import { findCredentialInBytes } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { filesOf } from '../tools/watch/dist/src/domain/scan.js';
import { parseScans } from '../tools/watch/dist/src/infrastructure/scan-schema.js';
import { privateStateDirectory, StateJournal } from '@architect-os/sandbox/state-journal';
import { committedLauncherTarget } from '../packages/sandbox/dist/src/planning-target.js';
import { parseLoopTarget } from '../packages/sandbox/dist/src/delivery-target.js';
import { standingReviewRefusal } from '../tools/loop/src/domain/chain.ts';
import { EffectiveJobs, validateJobs, validateRun } from '../tools/workflow-programs/src/domain/gate-run.ts';
import delivery from '../tools/deliver/deliver.json' with { type: 'json' };

const refusal = 'SPEC_REVIEW_PULL_REFUSED';
// Immutable GitHub identity of the launcher's architect-os target (journal §345).
const architectOsRepositoryId = 1221289132;
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
function requireReview(ok) {
  if (!ok) throw Error(refusal);
}

export const reviewPath = (stage, commit) => 'docs/reviews/' + commit + '/' + stage + '.txt';

export function reviewDocument({ stage, page, commit, step, target, previous, privatePaths = [] }) {
  const content = page.replace(unseenCharacters(), (ch) =>
    ch === '\n' ? ch : '\\u{' + ch.codePointAt(0).toString(16) + '}',
  );
  const text = [
    'Review ' + stage + ' for ' + step,
    'Target ' + target.repository + ' → ' + target.destination,
    'Local commit ' + commit,
    ...(previous ? ['Approved parent ' + previous] : []),
    ...(stage === 'plan' ? ['Approval allows a checked Build and a draft pull request only.'] : []),
    '',
    content,
  ].join('\n');
  requireReview(
    !findCredentialInBytes(Buffer.from(text)) && !privatePaths.some((path) => text.includes(path)),
  );
  return text;
}

// Check the proposed Git tree before either branch exists. A page may quote any decision script.
// Check that the base excludes the whole document from decision discovery, independently of
// scan-areas. Fail closed if that contract changes. Never execute code from the target checkout.
export function checkReviewTree(worktree, base, candidate, path, text) {
  verifyTree(worktree, base, candidate, path, text, false);
}

function verifyTree(worktree, base, candidate, path, text, historical) {
  const git = (args, input) =>
    hostGit('review tree', worktree, args, machineIndependentGitEnvironment(), 60_000, input).toString();
  requireReview(sha(base) && git(['rev-parse', 'HEAD']).trim() === base);
  if (!historical) {
    const source = git(['show', base + ':features/steps/decision-surface.ts']);
    requireReview(
      /^docs\/reviews\/[a-f0-9]{40}\/(?:intent|spec|plan)\.txt$/.test(path) &&
        source.includes('const DESCRIBES = /^docs\\/|') &&
        source.includes('this.paths = Object.keys(files).filter((file) => !DESCRIBES.test(file));'),
    );
  }
  const { areas, unscanned } = parseScans(git(['show', base + ':tools/watch/scans.json']));
  const expected = new Map();
  for (const row of git(['ls-tree', '-r', '-z', base]).split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t');
    requireReview(tab > 0);
    expected.set(row.slice(tab + 1), row.slice(0, tab));
  }
  requireReview(!expected.has(path) && new RegExp(unscanned).test(path));
  const blob = git(['hash-object', '--stdin', '--no-filters'], Buffer.from(text)).trim();
  expected.set(path, '100644 blob ' + blob);
  requireReview(candidate.truncated === false && Array.isArray(candidate.tree));
  const files = candidate.tree.filter((entry) => entry.type !== 'tree');
  for (const entry of files) {
    requireReview(expected.get(entry.path) === [entry.mode, entry.type, entry.sha].join(' '));
    expected.delete(entry.path);
  }
  requireReview(expected.size === 0);
  const remaining = new Set(files.map((entry) => entry.path));
  for (const area of areas) {
    const covered = filesOf(area, unscanned, files);
    requireReview(covered.length > 0);
    for (const entry of covered) requireReview(remaining.delete(entry.path));
  }
  const documents = new RegExp(unscanned);
  for (const name of remaining) requireReview(documents.test(name));
}

export function workstationReviews(config, token, runtime, request = fetch, resumeReviewed = false) {
  const trusted = committedLauncherTarget();
  requireReview(
    config.drafter.route.provider === 'openai' &&
      token &&
      trusted &&
      trusted.path === config.policy_source.path &&
      hash('sha256', trusted.bytes) === config.policy_source.proof.target_sha256,
  );
  const raw = JSON.parse(trusted.bytes);
  const target = parseLoopTarget(raw);
  requireReview(
    target.ok && target.operators !== 'none' && target.operators.length && raw.requires.identity.app,
  );
  privateStateDirectory(runtime, ['openai']);
  const history = new StateJournal(runtime, '${state}/openai/reviews.jsonl');
  return reviewPulls(
    {
      id: architectOsRepositoryId,
      target,
      privatePaths: [runtime, trusted.path, config.policy_source.worktree, config.intent_source.path],
      step: config.plan_step,
      app: raw.requires.identity.app,
      token,
      resumeReviewed,
      worktree: config.policy_source.worktree,
      announce: (url) => process.stderr.write('Review ' + url + '\n'),
      prior: (commit) =>
        history
          .read()
          .toString('utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
          .findLast((row) => ['proposed', 'approved'].includes(row.state) && row.commit === commit),
      record: (event) => history.appendLine(JSON.stringify(event)),
    },
    request,
  );
}

// GitHub REST API, Git database / trees, commits and references, Pull requests / reviews.
// The body of a review and the user-editable pull title are never approval inputs.
export function reviewPulls(
  {
    id,
    target,
    step,
    app,
    token,
    worktree,
    announce,
    diagnose = (message) => process.stderr.write(message + '\n'),
    record,
    privatePaths = [],
    prior = () => undefined,
    resumeReviewed = false,
  },
  request = fetch,
  wait = delay,
) {
  const { repository, destination } = target;
  requireReview(
    typeof repository === 'string' &&
      /^[a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+$/.test(repository) &&
      !['.', '..'].includes(repository.split('/')[1]) &&
      Number.isSafeInteger(id) &&
      id > 0,
  );
  const repo = '/repos/' + repository;
  let visibility;
  const matches = (r) => r?.id === id && r.full_name === repository && r.private === visibility;
  async function api(path, body) {
    const viewer = path === '/graphql';
    const response = await request('https://api.github.com' + (viewer ? path : repo + path), {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'architect-os-loop',
        'x-github-api-version': '2022-11-28',
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    requireReview(response.status === (body && !viewer ? 201 : 200));
    return response.json();
  }
  async function reviews(number) {
    const result = [];
    // The forge reader uses the same page size. GitHub lists reviews in chronological order.
    for (let page = 1; ; page++) {
      const rows = await api('/pulls/' + number + '/reviews?per_page=30&page=' + page);
      requireReview(Array.isArray(rows));
      for (const row of rows) {
        if (!target.operators.includes(row.user?.id)) continue;
        requireReview(
          row.user.type === 'User' &&
            sha(row.commit_id) &&
            ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED', 'COMMENTED', 'PENDING'].includes(row.state),
        );
        result.push({ reviewer: row.user.id, state: row.state, commit: row.commit_id });
      }
      if (rows.length < 30) return result;
    }
  }

  // These are PR runs against an isolated review base. Reuse the merge gate's effective-attempt
  // rules, but bind both refs to this review instead of assuming a merge into main.
  async function gate({ number, head, base }, review, root, awaitingApproval) {
    async function latest() {
      const { workflow_runs: runs, total_count: count } = await api(
        '/actions/workflows/gate.yml/runs?event=pull_request&head_sha=' + head + '&per_page=100&page=1',
      );
      requireReview(
        Array.isArray(runs) && runs.length === count && runs.every((r) => Number.isSafeInteger(r.id)),
      );
      const run = runs.sort((a, b) => b.id - a.id)[0];
      if (!run || run.status !== 'completed') return;
      requireReview(
        matches(run.repository) &&
          matches(run.head_repository) &&
          run.head_sha === head &&
          run.head_branch === review &&
          run.pull_requests.some(
            (p) =>
              p.number === number &&
              p.head.sha === head &&
              p.head.ref === review &&
              p.base.sha === base &&
              p.base.ref === root,
          ),
      );
      if (run.conclusion !== 'success') {
        requireReview(
          run.id > 0 &&
            run.event === 'pull_request' &&
            run.path === '.github/workflows/gate.yml' &&
            run.name === 'gate',
        );
        // Never print a URL or arbitrary text from a workflow response.
        const known = [
          'failure',
          'cancelled',
          'timed_out',
          'action_required',
          'neutral',
          'skipped',
          'stale',
          'startup_failure',
        ];
        const conclusion = known.includes(run.conclusion) ? run.conclusion : 'unknown';
        diagnose(
          `Review of PR #${number} stopped. Gate result ${conclusion}. https://github.com/${repository}/actions/runs/${run.id}`,
        );
        throw Error(refusal);
      }
      validateRun(run, repository);
      return run;
    }
    const run = await latest();
    // Still catch a failed rerun while waiting for the owner, without paging all jobs again.
    if (!run || awaitingApproval) return;
    const effective = new EffectiveJobs(run);
    let seen = 0,
      total;
    for (let page = 1; ; page++) {
      const { jobs, total_count: count } = await api(
        '/actions/runs/' + run.id + '/jobs?filter=all&per_page=100&page=' + page,
      );
      total ??= count;
      requireReview(Number.isSafeInteger(count) && count === total && Array.isArray(jobs) && jobs.length > 0);
      for (const job of jobs) effective.add(job);
      seen += jobs.length;
      requireReview(seen <= total);
      if (seen === total) break;
    }
    validateJobs(effective.jobs);
    const current = await latest();
    if (current?.id === run.id && current.run_attempt === run.run_attempt)
      return { run: run.id, attempt: run.run_attempt };
  }

  async function propose({ title, tree, start, root, review }) {
    const change = await api('/git/commits', { message: title, tree: tree.sha, parents: [start] });
    requireReview(
      sha(change.sha) &&
        change.tree.sha === tree.sha &&
        change.parents.length === 1 &&
        change.parents[0].sha === start,
    );
    for (const [name, value] of [
      [root, start],
      [review, change.sha],
    ]) {
      const created = await api('/git/refs', { ref: 'refs/heads/' + name, sha: value });
      requireReview(created.ref === 'refs/heads/' + name && created.object.sha === value);
    }
    const pull = await api('/pulls', {
      title,
      head: review,
      base: root,
      body: 'Review the text in Files changed. The launcher waits for your approval and both Gate jobs on this commit. No merge is needed.',
    });
    return { pull, head: change.sha };
  }

  // The PR base stays on its private ref. A separate read of the delivery branch determines
  // whether the reviewed inputs are still current, including after a long wait for a decision.
  let deliveryBase;
  async function requireCurrentTarget(expected) {
    const base = await api('/git/ref/heads/' + encodeURIComponent(destination));
    requireReview(
      base.ref === 'refs/heads/' + destination && base.object.type === 'commit' && sha(base.object.sha),
    );
    if (expected !== undefined && expected !== base.object.sha) {
      diagnose(
        'SPEC_REVIEW_TARGET_CHANGED — revalidate the delivery inputs on the current destination before Build.',
      );
      throw Error(refusal);
    }
    return base.object.sha;
  }

  let next = 0;
  let previous;
  return async (stage, page, commit, originalPage, requireExistingPull) => {
    try {
      requireReview(stage === ['intent', 'spec', 'plan'][next] && sha(commit));
      const saved = prior(commit);
      // A retry can only recheck the recorded pull. Never replace a refused or missing review.
      if (requireExistingPull) requireReview(saved);
      if (resumeReviewed) requireReview(saved?.state === (stage === 'plan' ? 'proposed' : 'approved'));
      const viewer = await api('/graphql', { query: 'query { viewer { login } }' });
      requireReview(!viewer.errors && viewer.data.viewer.login === app + '[bot]');
      const info = await api('');
      requireReview(typeof info.private === 'boolean');
      visibility ??= info.private;
      requireReview(matches(info) && info.archived === false && info.default_branch === destination);
      if (saved) {
        requireReview(
          saved.id === id &&
            saved.repository === repository &&
            saved.commit === commit &&
            saved.stage === stage &&
            sha(saved.base) &&
            sha(saved.head) &&
            Number.isSafeInteger(saved.number) &&
            saved.number > 0,
        );
        requireReview(deliveryBase === undefined || saved.base === deliveryBase);
      }
      const currentTarget = await requireCurrentTarget(saved ? saved.base : deliveryBase);
      const start = saved ? saved.base : currentTarget;
      const snapshot = await api('/git/commits/' + start);
      requireReview(snapshot.sha === start && sha(snapshot.tree.sha));
      const branch = 'aos-local/' + commit;
      const review = branch + '/review';
      const root = branch + '/base';
      const title = 'Review ' + stage + ' for ' + step;
      const render = (page) => reviewDocument({ stage, page, commit, step, target, previous, privatePaths });
      const text = render(page);
      const document = hash('sha256', text);
      const oldPath = 'tasks/reviews/' + commit + '/' + stage + '.txt';
      // Earlier approvals are still valid only on their exact, unchanged tree and passing Gate.
      const historical = saved?.path === oldPath && saved.state === 'approved' && stage !== 'plan';
      const path = historical ? oldPath : reviewPath(stage, commit);
      const tree = await api('/git/trees', {
        base_tree: snapshot.tree.sha,
        tree: [{ path, mode: '100644', type: 'blob', content: text }],
      });
      requireReview(sha(tree.sha) && tree.sha !== snapshot.tree.sha);
      const candidate = await api('/git/trees/' + tree.sha + '?recursive=1');
      requireReview(candidate.sha === tree.sha);
      verifyTree(worktree, start, candidate, path, text, historical);
      let head, pull, relocatedFrom, revisedFrom;
      if (saved) {
        // Never discover a review by its title. Reconstruct the entire expected tree from the
        // trusted base and canonical page. A pre-path journal permits only the one path move.
        pull = await api('/pulls/' + saved.number);
        head = pull.head.sha;
        requireReview(pull.number === saved.number && sha(head));
        const change = await api('/git/commits/' + head);
        requireReview(change.sha === head && change.tree.sha === tree.sha && change.parents.length === 1);
        if (saved.path === oldPath && !historical) {
          // A single fast-forward may replace an unapproved proposal with the host's canonical
          // Plan revision. Bind both documents, including their common approved Spec parent.
          requireReview(
            stage === 'plan' &&
              saved.state === 'proposed' &&
              !saved.relocatedFrom &&
              !saved.revisedFrom &&
              typeof originalPage === 'string' &&
              saved.document !== document &&
              head !== saved.head &&
              change.parents[0].sha === saved.head,
          );
          const original = render(originalPage);
          requireReview(hash('sha256', original) === saved.document);
          const before = await api('/git/commits/' + saved.head);
          requireReview(
            before.sha === saved.head &&
              sha(before.tree.sha) &&
              before.parents.length === 1 &&
              before.parents[0].sha === start,
          );
          const oldTree = await api('/git/trees/' + before.tree.sha + '?recursive=1');
          requireReview(oldTree.sha === before.tree.sha);
          verifyTree(worktree, start, oldTree, oldPath, original, true);
          requireReview(
            (await reviews(saved.number)).every((r) => r.commit !== saved.head || r.state === 'COMMENTED'),
          );
          revisedFrom = { head: saved.head, document: saved.document };
        } else if (saved.path === undefined) {
          requireReview(saved.document === document && change.parents[0].sha === saved.head);
          relocatedFrom = saved.head;
        } else {
          requireReview(saved.path === path && saved.document === document && head === saved.head);
          relocatedFrom = saved.relocatedFrom;
          revisedFrom = saved.revisedFrom;
          if (revisedFrom) {
            requireReview(
              stage === 'plan' &&
                !relocatedFrom &&
                sha(revisedFrom.head) &&
                typeof originalPage === 'string' &&
                revisedFrom.document === hash('sha256', render(originalPage)) &&
                revisedFrom.document !== document,
            );
          }
          requireReview(change.parents[0].sha === (revisedFrom?.head ?? relocatedFrom ?? start));
        }
      } else {
        ({ head, pull } = await propose({ title, tree, start, root, review }));
      }
      const number = pull.number;
      const verify = (p) =>
        requireReview(
          Number.isSafeInteger(number) &&
            number > 0 &&
            p.number === number &&
            p.state === 'open' &&
            p.draft === false &&
            p.user.type === 'Bot' &&
            p.user.login === app + '[bot]' &&
            matches(p.head.repo) &&
            matches(p.base.repo) &&
            p.head.ref === review &&
            p.head.sha === head &&
            p.base.ref === root &&
            p.base.sha === start,
        );
      verify(pull);
      const binding = {
        repository,
        id,
        number,
        stage,
        commit,
        head,
        base: start,
        document,
        path,
        ...(relocatedFrom && { relocatedFrom }),
        ...(revisedFrom && { revisedFrom }),
      };
      if (saved?.state !== 'approved' || head !== saved.head) record({ ...binding, state: 'proposed' });
      let announced = false;
      for (;;) {
        const decisions = await reviews(number);
        verify(await api('/pulls/' + number));
        const reason = standingReviewRefusal(decisions, target.operators, head);
        const staleMove =
          reason === 'APPROVAL_STALE' &&
          relocatedFrom &&
          decisions.some((r) => r.state === 'APPROVED' && r.commit === relocatedFrom);
        requireReview(
          !reason ||
            ((reason === 'NO_APPROVAL' || staleMove) &&
              !decisions.some((r) => r.state === 'DISMISSED' && r.commit !== relocatedFrom)),
        );
        const verdict = await gate(binding, review, root, announced && Boolean(reason));
        if (verdict && !announced) {
          verify(await api('/pulls/' + number));
          announce('https://github.com/' + repository + '/pull/' + number);
          announced = true;
        }
        if (verdict && !reason) {
          const current = await reviews(number);
          verify(await api('/pulls/' + number));
          requireReview(!standingReviewRefusal(current, target.operators, head));
          await requireCurrentTarget(start);
          record({ ...binding, state: 'approved', decisions: current, gate: verdict });
          deliveryBase = start;
          previous = commit;
          next++;
          return;
        }
        await wait(delivery.pollSeconds * 1000);
      }
    } catch {
      throw Error(refusal);
    }
  };
}
