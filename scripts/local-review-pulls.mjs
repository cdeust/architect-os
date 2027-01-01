// The human-readable pages go to the same repository as the final delivery.
// The delivery target, operators and App come from the trusted launcher. No CLI reviewer, URL or decision.
import { hash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { unseenCharacters } from '@architect-os/contracts';
import { findCredentialInBytes } from '@architect-os/sandbox';
import { privateStateDirectory, StateJournal } from '@architect-os/sandbox/state-journal';
import { committedLauncherTarget } from '../packages/sandbox/dist/src/planning-target.js';
import { parseLoopTarget } from '../packages/sandbox/dist/src/delivery-target.js';
import { standingReviewRefusal } from '../tools/loop/src/domain/chain.ts';
import delivery from '../tools/deliver/deliver.json' with { type: 'json' };

const refusal = 'SPEC_REVIEW_PULL_REFUSED';
// Immutable GitHub identity of the launcher's architect-os target (journal §345).
const architectOsRepositoryId = 1221289132;
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
function requireReview(ok) {
  if (!ok) throw Error(refusal);
}

export function workstationReviews(config, token, runtime, request = fetch) {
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
      announce: (url) => process.stderr.write('Review ' + url + '\n'),
      record: (event) => history.append(JSON.stringify(event) + '\n'),
    },
    request,
  );
}

// GitHub REST API, Git database / trees, commits and references, Pull requests / reviews.
// The body of a review and the user-editable pull title are never approval inputs.
export function reviewPulls(
  { id, target, step, app, token, announce, record, privatePaths = [] },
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

  let next = 0;
  let previous;
  return async (stage, page, commit) => {
    try {
      requireReview(stage === ['intent', 'spec', 'plan'][next] && sha(commit));
      const viewer = await api('/graphql', { query: 'query { viewer { login } }' });
      requireReview(!viewer.errors && viewer.data.viewer.login === app + '[bot]');
      const info = await api('');
      requireReview(typeof info.private === 'boolean');
      visibility ??= info.private;
      requireReview(matches(info) && info.archived === false && info.default_branch === destination);
      const base = await api('/git/ref/heads/' + encodeURIComponent(destination));
      requireReview(
        base.ref === 'refs/heads/' + destination && base.object.type === 'commit' && sha(base.object.sha),
      );
      const start = base.object.sha;
      const snapshot = await api('/git/commits/' + start);
      requireReview(snapshot.sha === start && sha(snapshot.tree.sha));
      const branch = 'aos-local/' + commit;
      const review = branch + '/review';
      const root = branch + '/base';
      const title = 'Review ' + stage + ' for ' + step;
      const content = page.replace(unseenCharacters(), (ch) =>
        ch === '\n' ? ch : '\\u{' + ch.codePointAt(0).toString(16) + '}',
      );
      const text = [
        title,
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
      const tree = await api('/git/trees', {
        base_tree: snapshot.tree.sha,
        tree: [
          { path: 'reviews/' + commit + '/' + stage + '.txt', mode: '100644', type: 'blob', content: text },
        ],
      });
      requireReview(sha(tree.sha) && tree.sha !== snapshot.tree.sha);
      const change = await api('/git/commits', { message: title, tree: tree.sha, parents: [start] });
      requireReview(
        sha(change.sha) &&
          change.tree.sha === tree.sha &&
          change.parents.length === 1 &&
          change.parents[0].sha === start,
      );
      const head = change.sha;
      for (const [name, value] of [
        [root, start],
        [review, head],
      ]) {
        const created = await api('/git/refs', { ref: 'refs/heads/' + name, sha: value });
        requireReview(created.ref === 'refs/heads/' + name && created.object.sha === value);
      }
      const pull = await api('/pulls', {
        title,
        head: review,
        base: root,
        body: 'Review the text in Files changed. Approve this revision or request changes. No merge is needed.',
      });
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
        document: hash('sha256', text),
      };
      record({ ...binding, state: 'proposed' });
      announce('https://github.com/' + repository + '/pull/' + number);
      for (;;) {
        const decisions = await reviews(number);
        verify(await api('/pulls/' + number));
        const reason = standingReviewRefusal(decisions, target.operators, head);
        if (!reason) {
          record({ ...binding, state: 'approved', decisions });
          previous = commit;
          next++;
          return;
        }
        requireReview(reason === 'NO_APPROVAL' && !decisions.some((r) => r.state === 'DISMISSED'));
        await wait(delivery.pollSeconds * 1000);
      }
    } catch {
      throw Error(refusal);
    }
  };
}
