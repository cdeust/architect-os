// @ts-check
// The branch whose specimens are played (docs/design/journal/433.md), read and written by the trusted checkout of main.
// Nothing of it is checked out: its files are read from the objects of git, and what it receives is committed through a
// private index. Only the network calls receive a credential.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit, NO_TIME_LIMIT } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { address, fetchRevision } from './stage-revision.mjs';

/** @param {string} code @returns {never} */
const refuse = (code) => {
  throw Error('SPECIMEN_' + code);
};

/**
 * Git in the checkout; a failure is the refusal `code`, without what git printed.
 * @param {string[]} args @param {string} code @param {Record<string, string>} [environment] @param {Buffer} [input]
 */
function git(args, code, environment = {}, input) {
  const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', ...environment });
  try {
    return hostGit('specimens', process.cwd(), args, env, NO_TIME_LIMIT, input).toString().trim();
  } catch {
    return refuse(code);
  }
}

/** The commits come one by one, without what precedes them: a session needs a tree, and a delivery a parent. */
const treeOf = (/** @type {string} */ sha) => fetchRevision(sha).toSpliced(1, 0, '--depth=1');

/** @param {string | undefined} branch @param {string | undefined} token */
export function branchOf(branch, token) {
  // The closed set of characters of pull-request-delivery.yml: the name goes into a refspec.
  if (!branch || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(branch) || branch.includes('..'))
    refuse('BRANCH_INVALID');
  if (branch === 'main') refuse('BRANCH_INVALID');
  if (!token) refuse('ENVIRONMENT_INVALID');
  const ref = 'refs/heads/' + branch;
  const auth = tokenConfiguration({ address, token });
  const tip = () => {
    const [sha] = git(['ls-remote', '--heads', address, ref], 'REMOTE_UNREAD', auth).split('\t');
    return /^[0-9a-f]{40}$/.test(sha ?? '') ? /** @type {string} */ (sha) : refuse('BRANCH_ABSENT');
  };
  const fetch = (/** @type {string} */ sha) => void git(treeOf(sha), 'COMMIT_UNREAD', auth);
  return {
    fetch,
    /** The commit the branch is at, its tree at hand. */
    head() {
      const sha = tip();
      fetch(sha);
      return sha;
    },
    /**
     * Puts `files` on the branch in one commit after `parent`; false when the branch has moved from it meanwhile.
     * @param {string} parent @param {Record<string, string>} files @param {string} message
     */
    commit(parent, files, message) {
      const head = committed(parent, files, message);
      try {
        git(
          ['push', '--force-with-lease=' + ref + ':' + parent, address, head + ':' + ref],
          'PUSH_FAILED',
          auth,
        );
        return true;
      } catch (error) {
        // The push of somebody else came first: the caller reads the branch again. Any other failure is one.
        if (tip() === parent) throw error;
        return false;
      }
    },
  };
}

/** @param {string} parent @param {Record<string, string>} files @param {string} message */
function committed(parent, files, message) {
  const folder = mkdtempSync(join(tmpdir(), 'aos-specimens-'));
  const index = { GIT_INDEX_FILE: join(folder, 'index') };
  try {
    git(['read-tree', parent], 'GIT_FAILED', index);
    for (const [path, text] of Object.entries(files)) {
      const blob = git(['hash-object', '-w', '--no-filters', '--stdin'], 'GIT_FAILED', {}, Buffer.from(text));
      git(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path], 'GIT_FAILED', index);
    }
    const tree = git(['write-tree'], 'GIT_FAILED', index);
    const email = 'specimens@architect-os.invalid';
    return git(['commit-tree', tree, '-p', parent, '-m', message], 'GIT_FAILED', {
      GIT_AUTHOR_NAME: 'Architect OS',
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: 'Architect OS',
      GIT_COMMITTER_EMAIL: email,
    });
  } finally {
    rmSync(folder, { recursive: true });
  }
}
