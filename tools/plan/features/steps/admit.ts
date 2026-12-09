import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { mock } from 'node:test';
import { Given, Then, When } from '@cucumber/cucumber';
import type {
  AdmissionRequest,
  IssuedAdmission,
  NextAdmissionRequest,
  ProofRequest,
} from '@architect-os/sandbox/step-admission-issuer';
import { runAdmit } from '../../src/main.js';
import { launcherIssuers } from '../../src/infrastructure/admission.js';
import {
  exposesAccessList,
  exposesPosixAccessList,
  requireNoAccessList,
  showsUnreadAccessList,
} from '@architect-os/sandbox/state-journal';
import { requirePrivateOutputs } from '../../src/infrastructure/private-output.js';

const SANDBOX = join(import.meta.dirname, '..', '..', '..', '..', 'packages', 'sandbox');

interface World {
  state: Record<string, unknown>;
  cleanups: (() => void)[];
}
interface Sources {
  root: string;
  define: string;
  proposal: string;
  policy: string;
  decision: string;
  preview: {
    approval_sha256: string;
    files: Record<string, string>;
    manifest: { step: string; source_sha256: Record<string, string>; files_sha256: Record<string, string> };
    independent_reviews: { define: unknown; plan: unknown };
  };
}
interface Admission {
  requests: AdmissionRequest[];
  /** The next-pass requests the issuer was asked for. */
  nextRequests: NextAdmissionRequest[];
  /** The specimens the issuer of a specimen receipt was asked for. */
  specimens: string[];
  /** The Steps whose specimen proof the issuer was asked to derive. */
  proofs: ProofRequest[];
  /** What happens on the host while the proof is derived. */
  whileDeriving?: () => void;
  failure?: () => never;
  code?: number;
  out: string;
  err: string;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const sources = (world: World) => {
  const value = world.state['planSources'] as Sources | undefined;
  assert.ok(value, 'a materialized Plan is required');
  return value;
};
const admission = (world: World): Admission => {
  world.state['admission'] ??= {
    requests: [],
    nextRequests: [],
    specimens: [],
    proofs: [],
    out: '',
    err: '',
  };
  return world.state['admission'] as Admission;
};
/** Every call the entry made to an issuer, whatever it asked for. */
const calls = (state: Admission) =>
  state.requests.length + state.nextRequests.length + state.specimens.length + state.proofs.length;
const USAGE =
  'architect-os admit: usage: admit <define> <reviewed-plan> <policy> <decision> <specimens> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> [<new-output>] | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen>; the first word selects the form: a Define file named proof is written ./proof\n';
const ISSUED: IssuedAdmission = {
  path: '/authority/delivery-' + 'c'.repeat(64) + '.json',
  approved_sha256: 'c'.repeat(64),
};
/** What the issuer of the scenario gives as the proof of a Step: written here, in the form of the receipt. */
const PROOF = [
  {
    role: 'build',
    model: { provider: 'anthropic' as const, model: 'operator-build' },
    prompt_sha256: 'a'.repeat(64),
    oracle_sha256: 'b'.repeat(64),
    cases_sha256: 'd'.repeat(64),
    results: [
      {
        id: 'build-anchor',
        input_sha256: 'e'.repeat(64),
        expected: { verdict: 'pass' as const, findings: ['F1'] },
        observed: { verdict: 'pass' as const, findings: ['F1'] },
      },
    ],
  },
];

Then('the reviewed Plan folder holds exactly the approved files of the preview', function (this: World) {
  const { preview } = sources(this);
  const folder = this.state['planFolder'] as string;
  assert.deepEqual(readdirSync(folder).sort(), Object.keys(preview.files).sort());
  for (const [name, text] of Object.entries(preview.files)) {
    assert.equal(readFileSync(join(folder, name), 'utf8'), text);
    assert.equal(preview.manifest.files_sha256[name], hash(text));
  }
  assert.ok(preview.manifest.source_sha256['reviewed_plan']);
});

Given('the issuer refuses with {string}', function (this: World, code: string) {
  admission(this).failure = () => {
    throw new Error(code);
  };
});

Given('the issuer fails with {string}', function (this: World, failure: string) {
  const thrown: Record<string, unknown> = {
    'an unnamed error': new Error('boom'),
    'a code with a tail': new Error('ADMIT_TREE_DIRTY at the host'),
    'a code with a head': new Error('not ADMIT_TREE_DIRTY'),
    'a code without a name': new Error('ADMIT_'),
    'a thrown string': 'ADMIT_TREE_DIRTY',
    'a plain object with a code message': { message: 'ADMIT_TREE_DIRTY' },
  };
  admission(this).failure = () => {
    throw thrown[failure];
  };
});

/** The entry on these arguments, each issuer recording what it was asked and failing as the scenario set. */
function run(world: World, args: readonly string[]): void {
  const state = admission(world);
  state.code = runAdmit(
    {
      argv: [process.execPath, 'admit', ...args],
      stdout: { write: (text) => (state.out += text) },
      stderr: { write: (text) => (state.err += text) },
    },
    {
      step: (request) => {
        state.requests.push(request);
        if (state.failure) state.failure();
        return ISSUED;
      },
      next: (request) => {
        state.nextRequests.push(request);
        if (state.failure) state.failure();
        return ISSUED;
      },
      specimen: (specimen) => {
        state.specimens.push(specimen);
        if (state.failure) state.failure();
        return ISSUED;
      },
      proof: (request) => {
        state.proofs.push(request);
        state.whileDeriving?.();
        if (state.failure) state.failure();
        return PROOF;
      },
    },
  );
}

/** The arguments of the Step form, the operator's specimens file fifth, after `change` altered them or their files. */
function changedArguments(world: World, change: string): string[] {
  const item = sources(world);
  const folder = world.state['planFolder'] as string;
  const specimens = join(item.root, 'specimens.json');
  writeFileSync(specimens, JSON.stringify([{ role: 'build' }]));
  let args = [
    item.define,
    item.proposal,
    item.policy,
    item.decision,
    specimens,
    folder,
    '/the/worktree',
    '/the/target.json',
  ];
  const set = (index: number, value: string) => (args[index] = value);
  const checkout = () => {
    const repo = join(item.root, 'checkout');
    mkdirSync(join(repo, 'intake'), { recursive: true });
    writeFileSync(join(repo, '.git'), 'gitdir: /some/repo/.git/worktrees/checkout');
    return repo;
  };
  switch (change) {
    case 'measured specimens':
      break;
    case 'an invalid Define':
      writeFileSync(item.define, '{');
      break;
    case 'a missing policy':
      set(2, join(item.root, 'absent.json'));
      break;
    case 'an unreviewed proposal': {
      const reviewed = JSON.parse(readFileSync(item.proposal, 'utf8'));
      writeFileSync(item.proposal, JSON.stringify(reviewed.reviewed_plan.proposal));
      break;
    }
    case 'no decision':
      set(3, join(item.root, 'absent-decision.json'));
      break;
    case 'a decision that is not JSON':
      writeFileSync(item.decision, 'approve');
      break;
    case 'a decision for another preview':
      writeFileSync(
        item.decision,
        JSON.stringify({ version: 1, decision: 'approve', approval_sha256: 'a'.repeat(64) }),
      );
      break;
    case 'a rejected decision':
      writeFileSync(
        item.decision,
        JSON.stringify({ version: 1, decision: 'reject', approval_sha256: item.preview.approval_sha256 }),
      );
      break;
    case 'no specimens':
      set(4, join(item.root, 'absent-specimens.json'));
      break;
    case 'specimens that are not JSON':
      writeFileSync(specimens, '[');
      break;
    case 'a relative folder':
      // A relative path that would resolve, from this process, to the very folder Plan materialized.
      set(5, relative(process.cwd(), folder));
      break;
    case 'a folder of another name': {
      const other = join(dirname(folder), 'other');
      renameSync(folder, other);
      set(5, other);
      break;
    }
    case 'a non-normalized folder':
      set(5, dirname(folder) + '/./delivery');
      break;
    case 'an absent folder':
      set(5, join(item.root, 'absent', 'delivery'));
      break;
    case 'a folder inside a checkout': {
      const inside = join(checkout(), 'intake', 'delivery');
      renameSync(folder, inside);
      set(5, inside);
      break;
    }
    case 'a folder linked into a checkout': {
      const inside = join(checkout(), 'intake', 'delivery');
      renameSync(folder, inside);
      mkdirSync(join(item.root, 'alias'));
      symlinkSync(inside, join(item.root, 'alias', 'delivery'));
      set(5, join(item.root, 'alias', 'delivery'));
      break;
    }
    case 'seven arguments':
      args = args.slice(0, 7);
      break;
    case 'nine arguments':
      args = [...args, 'extra'];
      break;
    case 'an empty argument':
      set(7, '');
      break;
    case 'the specimen form without a specimen':
      args = ['specimen'];
      break;
    case 'the specimen form with an empty specimen':
      args = ['specimen', ''];
      break;
    case 'the specimen form with two specimens':
      args = ['specimen', 'build-anchor', 'scout-anchor'];
      break;
    case 'two arguments of another form':
      args = ['receipt', 'build-anchor'];
      break;
    case 'the specimen form':
      args = ['specimen', 'build-anchor'];
      break;
    case 'the proof form with six inputs':
      args = ['proof', ...args.slice(0, 6)];
      break;
    case 'the proof form with an output and one more':
      args = [
        'proof',
        ...args.slice(0, 3),
        args[3]!,
        folder,
        '/the/worktree',
        '/the/target.json',
        join(item.root, 'out.json'),
        'extra',
      ];
      break;
    case 'the proof form with an empty input':
      args = ['proof', item.define, item.proposal, item.policy, item.decision, folder, '/the/worktree', ''];
      break;
    case 'the proof form alone':
      args = ['proof'];
      break;
    case 'the proof form with one input':
      args = ['proof', item.define];
      break;
    case 'the next form alone':
      args = ['next'];
      break;
    case 'the next form with four inputs':
      args = ['next', '/prev.json', '/published', '/retained', folder];
      break;
    case 'the next form with six inputs':
      args = ['next', '/prev.json', '/published', '/retained', folder, '/the/worktree', 'extra'];
      break;
    case 'the next form with an empty input':
      args = ['next', '/prev.json', '/published', '/retained', folder, ''];
      break;
    case 'six arguments of another form':
      args = ['other', '/prev.json', '/published', '/retained', folder, '/the/worktree'];
      break;
    default:
      throw new Error(change);
  }
  return args;
}

When('the host runs admit with {string}', function (this: World, change: string) {
  run(this, changedArguments(this, change));
});

When('the host runs admit proof with {string}', function (this: World, change: string) {
  // The inputs of the Step form without the operator's specimens file, after the word that chooses the form.
  const [define, proposal, policy, decision, , folder, worktree, target] = changedArguments(this, change);
  run(this, ['proof', define!, proposal!, policy!, decision!, folder!, worktree!, target!]);
});

When('the host runs admit next with {string}', function (this: World, change: string) {
  const item = sources(this);
  const nextFolder = join(item.root, 'next-intake', 'delivery-p2');
  mkdirSync(nextFolder, { recursive: true });
  const checkout = () => {
    const repo = join(item.root, 'next-checkout');
    mkdirSync(join(repo, 'intake'), { recursive: true });
    writeFileSync(join(repo, '.git'), 'gitdir: /some/repo/.git/worktrees/next-checkout');
    return repo;
  };
  let folder = nextFolder;
  switch (change) {
    case 'a valid next folder':
      break;
    case 'a relative next folder':
      folder = relative(process.cwd(), nextFolder);
      break;
    case 'a non-normalized next folder':
      folder = dirname(nextFolder) + '/./delivery-p2';
      break;
    case 'an absent next folder':
      folder = join(item.root, 'absent', 'delivery-p2');
      break;
    case 'a next folder inside a checkout': {
      const inside = join(checkout(), 'intake', 'delivery-p2');
      renameSync(nextFolder, inside);
      folder = inside;
      break;
    }
    case 'a next folder linked into a checkout': {
      const inside = join(checkout(), 'intake', 'delivery-p2');
      renameSync(nextFolder, inside);
      mkdirSync(join(item.root, 'next-alias'), { recursive: true });
      symlinkSync(inside, join(item.root, 'next-alias', 'delivery-p2'));
      folder = join(item.root, 'next-alias', 'delivery-p2');
      break;
    }
    case 'a next folder with an invalid name': {
      const bad = join(item.root, 'next-intake', 'BAD_NAME');
      mkdirSync(bad, { recursive: true });
      folder = bad;
      break;
    }
    default:
      throw new Error(change);
  }
  this.state['nextFolder'] = folder;
  run(this, [
    'next',
    '/authority/delivery-prev.json',
    '/worktree/steps/delivery',
    '/runtime/state/steps/r1/delivery',
    folder,
    '/the/worktree',
  ]);
});

Then(
  'admit asked the next issuer for {string} alone and prints its receipt',
  function (this: World, step: string) {
    const state = admission(this);
    assert.deepEqual(
      { code: state.code, err: state.err, calls: calls(state), nextRequests: state.nextRequests },
      {
        code: 0,
        err: '',
        calls: 1,
        nextRequests: [
          {
            previousReceipt: '/authority/delivery-prev.json',
            published: '/worktree/steps/delivery',
            retained: '/runtime/state/steps/r1/delivery',
            folder: this.state['nextFolder'],
            worktree: '/the/worktree',
          },
        ],
      },
    );
    assert.equal(state.out, JSON.stringify({ status: 'issued', step, ...ISSUED }) + '\n');
  },
);

Then('admit refuses with {string} before the issuer', function (this: World, code: string) {
  const state = admission(this);
  assert.deepEqual(
    { code: state.code, out: state.out, err: state.err, calls: calls(state) },
    { code: 2, out: '', err: `architect-os admit: ${code}\n`, calls: 0 },
  );
});

Then('admit prints its usage before the issuer', function (this: World) {
  const state = admission(this);
  assert.deepEqual(
    { code: state.code, out: state.out, err: state.err, calls: calls(state) },
    { code: 2, out: '', err: USAGE, calls: 0 },
  );
});

Then(
  'admit exits with {int} and the diagnostic {string}',
  function (this: World, code: number, diagnostic: string) {
    const state = admission(this);
    assert.deepEqual(
      { code: state.code, out: state.out, err: state.err, calls: calls(state) },
      { code, out: '', err: `architect-os admit: ${diagnostic}\n`, calls: 1 },
    );
  },
);

/** The Plan the entry hands to the issuer for the preview of the scenario: its manifest, approval and reviews. */
function approvedPlan(world: World) {
  const { manifest, approval_sha256, independent_reviews: reviews } = sources(world).preview;
  const { define, proposal, reviewed_plan } = manifest.source_sha256;
  return {
    manifest,
    approval: { version: 1, decision: 'approve', approval_sha256 },
    define: { sha256: define, review: reviews.define },
    plan: {
      sha256: proposal,
      define_sha256: define,
      raw_receipt_sha256: reviewed_plan,
      review: reviews.plan,
    },
  };
}

Then(
  'the issuer received the approved manifest, its approval and both independent reviews',
  function (this: World) {
    const { preview, root } = sources(this);
    const state = admission(this);
    const [request, ...others] = state.requests;
    assert.equal(others.length, 0);
    assert.equal(calls(state), 1);
    const { manifest } = preview;
    assert.deepEqual(request, {
      plan: approvedPlan(this),
      specimens: [{ role: 'build' }],
      folder: this.state['planFolder'],
      worktree: '/the/worktree',
      target: '/the/target.json',
    });
    // The digest the issuer will check is the one the operator approved.
    assert.equal(request!.plan.approval.approval_sha256, hash(JSON.stringify(manifest)));
    assert.equal(
      JSON.stringify(Object.keys(request!.plan.manifest.source_sha256)),
      JSON.stringify(Object.keys(manifest.source_sha256)),
    );
    assert.ok(root);
  },
);

Then(
  'the issuer was asked for the proof of the approved manifest, its approval and both independent reviews, and for no receipt',
  function (this: World) {
    const state = admission(this);
    // The request of a receipt without the operator's file: no key more, and no other call.
    assert.deepEqual(state.proofs, [
      {
        plan: approvedPlan(this),
        folder: this.state['planFolder'],
        worktree: '/the/worktree',
        target: '/the/target.json',
      },
    ]);
    assert.equal(calls(state), 1);
  },
);

Then(
  'admit prints the proof alone, in one line that reads back as the specimens file',
  function (this: World) {
    const state = admission(this);
    assert.deepEqual(
      { code: state.code, err: state.err, out: state.out },
      { code: 0, err: '', out: JSON.stringify(PROOF) + '\n' },
    );
    assert.deepEqual(JSON.parse(state.out), PROOF);
  },
);

Then('admit prints the issued receipt', function (this: World) {
  const state = admission(this);
  assert.equal(state.code, 0, state.err);
  assert.equal(state.err, '');
  assert.equal(state.out, JSON.stringify({ status: 'issued', step: 'delivery', ...ISSUED }) + '\n');
});

When('the admit entry runs without arguments', async function (this: World) {
  const argv = process.argv;
  const exitCode = process.exitCode;
  let err = '';
  const write = mock.method(process.stderr, 'write', (chunk: string) => {
    err += chunk;
    return true;
  });
  process.argv = [process.execPath, 'admit-cli.ts'];
  try {
    await import('../../src/admit-cli.js');
    this.state['admitEntry'] = { code: process.exitCode, err };
  } finally {
    write.mock.restore();
    process.argv = argv;
    process.exitCode = exitCode;
  }
});

Then('the admit entry printed its usage and set the exit code 2', function (this: World) {
  assert.deepEqual(this.state['admitEntry'], {
    code: 2,
    err: USAGE,
  });
});

Then(
  'admit asked the specimen issuer for {string} alone and prints its receipt',
  function (this: World, id: string) {
    const state = admission(this);
    assert.deepEqual(
      { code: state.code, err: state.err, specimens: state.specimens, calls: calls(state) },
      { code: 0, err: '', specimens: [id], calls: 1 },
    );
    assert.equal(state.out, JSON.stringify({ status: 'issued', specimen: id, ...ISSUED }) + '\n');
  },
);

/** A launcher root of the scenario outside any repository: the specimens file of this package, never committed. */
function launcherRoot(world: World): string {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'aos-admit-launcher-')));
  world.cleanups.push(() => rmSync(checkout, { recursive: true, force: true }));
  const sandbox = join(checkout, 'packages', 'sandbox');
  mkdirSync(join(sandbox, 'specimens'), { recursive: true });
  writeFileSync(
    join(sandbox, 'specimens', 'specimens.json'),
    readFileSync(join(SANDBOX, 'specimens', 'specimens.json')),
  );
  return sandbox;
}

When(
  'the host runs admit specimen {string} with the production issuers on a launcher that is not a git checkout',
  function (this: World, id: string) {
    const state = admission(this);
    state.code = runAdmit(
      {
        argv: [process.execPath, 'admit', 'specimen', id],
        stdout: { write: (text) => (state.out += text) },
        stderr: { write: (text) => (state.err += text) },
      },
      launcherIssuers(launcherRoot(this)),
    );
  },
);

When('the host runs admit next with the production issuers on an invalid worktree', function (this: World) {
  const item = sources(this);
  const nextFolder = join(item.root, 'next-prod', 'delivery-p2');
  mkdirSync(nextFolder, { recursive: true });
  const state = admission(this);
  state.code = runAdmit(
    {
      argv: [
        process.execPath,
        'admit',
        'next',
        '/authority/delivery-prev.json',
        '/worktree/steps/delivery',
        '/runtime/state/steps/r1/delivery',
        nextFolder,
        join(item.root, 'not-a-worktree'),
      ],
      stdout: { write: (text) => (state.out += text) },
      stderr: { write: (text) => (state.err += text) },
    },
    launcherIssuers(launcherRoot(this)),
  );
});

Then('admit exits with 2, says {string} and prints nothing', function (this: World, code: string) {
  const state = admission(this);
  assert.deepEqual(
    { code: state.code, out: state.out, err: state.err },
    { code: 2, out: '', err: `architect-os admit: ${code}\n` },
  );
});

/**
 * Where the proof is kept, one change at a time: a directory of its own, private, in a physical temporary directory
 * that no one else can write in, and the output a new name in it.
 */
function proofOutput(world: World, place: string): { output: string; created: string; foreign: boolean } {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'proof-out-'));
  world.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const directory = join(base, 'private');
  mkdirSync(directory, { mode: 0o700 });
  chmodSync(directory, 0o700);
  let output = join(directory, 'specimens.json');
  let created = output;
  let foreign = false;
  switch (place) {
    case 'a private directory':
      break;
    case 'a relative path':
      output = './specimens.json';
      created = resolve('specimens.json');
      break;
    case 'a dirty path':
      output = `${directory}/./specimens.json`;
      break;
    case 'a public directory':
      chmodSync(directory, 0o755);
      break;
    case 'a group directory':
      chmodSync(directory, 0o770);
      break;
    case 'a setgid directory':
      chmodSync(directory, 0o2700);
      break;
    case "another account's directory":
      foreign = true;
      break;
    case 'a linked directory':
      symlinkSync(directory, join(base, 'alias'), 'dir');
      output = join(base, 'alias', 'specimens.json');
      break;
    case 'a linked ancestor':
      mkdirSync(join(base, 'holder', 'inner'), { recursive: true, mode: 0o700 });
      chmodSync(join(base, 'holder', 'inner'), 0o700);
      symlinkSync(join(base, 'holder'), join(base, 'via'), 'dir');
      output = join(base, 'via', 'inner', 'specimens.json');
      created = join(base, 'holder', 'inner', 'specimens.json');
      break;
    case 'an absent directory':
      output = created = join(base, 'absent', 'specimens.json');
      break;
    case 'a file parent':
      writeFileSync(join(base, 'plain-file'), '');
      output = created = join(base, 'plain-file', 'specimens.json');
      break;
    case 'an ancestor open to the group':
      chmodSync(base, 0o770);
      break;
    case 'an ancestor open to everyone':
      chmodSync(base, 0o707);
      break;
    case 'a distant ancestor open to the group':
      mkdirSync(join(base, 'outer', 'middle', 'private'), { recursive: true, mode: 0o700 });
      chmodSync(join(base, 'outer', 'middle', 'private'), 0o700);
      chmodSync(join(base, 'outer'), 0o770);
      output = created = join(base, 'outer', 'middle', 'private', 'specimens.json');
      break;
    case 'a sticky shared ancestor':
      chmodSync(base, 0o1777);
      break;
    case 'a checkout directory':
      mkdirSync(join(directory, '.git'));
      break;
    case 'a checkout descendant':
      mkdirSync(join(base, '.git'));
      break;
    case 'a linked worktree':
      writeFileSync(join(base, '.git'), 'gitdir: elsewhere\n');
      break;
    case 'an occupied output':
      writeFileSync(output, 'operator notes', { mode: 0o600 });
      break;
    default:
      assert.fail(place);
  }
  return { output, created, foreign };
}

When('the host runs admit proof keeping the proof in {string}', function (this: World, place: string) {
  const [define, proposal, policy, decision, , folder, worktree, target] = changedArguments(
    this,
    'measured specimens',
  );
  const { output, created, foreign } = proofOutput(this, place);
  this.state['proofOutput'] = created;
  const args = ['proof', define!, proposal!, policy!, decision!, folder!, worktree!, target!, output];
  if (!foreign) {
    run(this, args);
    // Where the place is one the host accepts, a refusal says which directory it did not like.
    if (
      (place === 'a private directory' || place === 'a sticky shared ancestor') &&
      !admission(this).whileDeriving
    ) {
      let cause = 'the check accepts the place';
      try {
        requirePrivateOutputs('OUTPUT', [output]);
      } catch (error) {
        cause = (error as Error).message;
      }
      assert.equal(admission(this).code, 0, `the host refused ${place}: ${cause}`);
    }
    return;
  }
  // A test cannot give a directory to another account without privilege: the host reads it as an account that is not
  // its owner.
  const getuid = process.getuid!;
  const owner = getuid();
  process.getuid = () => owner + 1;
  try {
    run(this, args);
  } finally {
    process.getuid = getuid;
  }
});

Then('no file was kept', function (this: World) {
  assert.equal(existsSync(this.state['proofOutput'] as string), false);
});

Then(
  'the kept file holds that line, mode 0600, and the issuer derived the proof once',
  function (this: World) {
    const state = admission(this);
    const kept = this.state['proofOutput'] as string;
    assert.equal(readFileSync(kept, 'utf8'), state.out);
    assert.equal(statSync(kept).mode & 0o7777, 0o600);
    assert.equal(state.proofs.length, 1);
  },
);

Then('the occupied output keeps its bytes', function (this: World) {
  assert.equal(readFileSync(this.state['proofOutput'] as string, 'utf8'), 'operator notes');
});

Then(
  'the check of a private output refuses an ancestor of another account and accepts the same path for its own',
  function (this: World) {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'proof-out-'));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    mkdirSync(join(base, 'private'), { mode: 0o700 });
    chmodSync(join(base, 'private'), 0o700);
    const path = join(base, 'private', 'specimens.json');
    const account = process.getuid!();
    requirePrivateOutputs('OUTPUT', [path], account);
    assert.throws(
      () => requirePrivateOutputs('OUTPUT', [path], account + 1),
      /unsafe ancestor of a private output/,
    );
  },
);

Then(
  'the access list read as {string} is {string}',
  function (this: World, listing: string, verdict: string) {
    const mac = 'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share\n';
    const listings: Record<string, string> = {
      'a macOS entry that allows': `${mac} 0: user:_www allow list,search\n`,
      'a macOS entry that only denies': `${mac} 0: group:everyone deny delete\n`,
      'a macOS directory without entry': 'drwxr-xr-x  3 me  staff  96  9 déc.  08:41 share\n',
      'a macOS deny entry then an allowing entry of another directory': `${mac} 0: group:everyone deny delete\n${mac} 0: user:_www allow list\n`,
    };
    assert.equal(exposesAccessList(listings[listing]!) ? 'exposed' : 'harmless', verdict);
  },
);

Then(
  'the posix access list of {string} read for the account {int} is {string}',
  function (this: World, kind: string, account: number, verdict: string) {
    const base = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
    const head = (name: string) => `# file: ${name}\n# owner: root\n# group: root\n`;
    const lists: Record<string, string> = {
      'only the base entries': head('private') + base,
      'the account itself named': head('private') + base.replace('group::', 'user:1001:rwx\ngroup::'),
      'another account named on the parent':
        head('private') + base.replace('group::', 'user:1002:r-x\ngroup::'),
      'another account named on an ancestor that cannot write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'user:1002:r-x\ngroup::'),
      'another account named on an ancestor that can write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'user:1002:rwx\ngroup::'),
      'another account named whose write the mask removes':
        head('private') +
        base +
        '\n' +
        head('home') +
        'user::rwx\nuser:1002:rwx\t#effective:r-x\ngroup::r-x\nmask::r-x\nother::r-x\n',
      'a named group on an ancestor that can write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'group:1002:rwx\ngroup::'),
      'a default entry on the parent':
        head('private') + base + 'default:user::rwx\ndefault:group::r-x\ndefault:other::r-x\n',
      'a default entry on an ancestor':
        head('private') + base + '\n' + head('home') + base + 'default:user::rwx\ndefault:other::r-x\n',
    };
    assert.equal(exposesPosixAccessList(lists[kind]!, account) ? 'exposed' : 'harmless', verdict);
  },
);

/**
 * A probe in the place of `ls`: a shell script that insists on being called as the host calls it (an option, `--`,
 * the directories, the locale `C`) and prints what the system it stands for would print.
 */
function fakeProbe(directory: string, kind: string): string {
  const header = '#!/bin/sh\n[ "$2" = "--" ] && [ $# -ge 3 ] && [ "$LC_ALL" = "C" ] || exit 3\n';
  const mode = 'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share';
  const plain = 'drwx------  2 me me 4096 Dec  9 08:41 private';
  const cases: Record<string, string> = {
    'a macOS probe that lists an allowing entry': `-lde) printf '%s\\n' '${mode}' ' 0: user:_www allow list' ;;\n -ld) exit 3 ;;`,
    'a macOS probe that lists a deny entry only': `-lde) printf '%s\\n' '${mode}' ' 0: group:everyone deny delete' ;;\n -ld) exit 3 ;;`,
    'a probe without -e that shows a plus': `-lde) exit 2 ;;\n -ld) printf '%s\\n' 'drwx------+ 2 me me 4096 Dec  9 08:41 private' ;;`,
    'a probe without -e that shows none': `-lde) exit 2 ;;\n -ld) printf '%s\\n' '${plain}' ;;`,
    'a probe that fails': '-lde|-ld) exit 5 ;;',
  };
  const path = join(directory, 'probe.sh');
  writeFileSync(path, `${header}case "$1" in\n ${cases[kind]!}\n *) exit 3 ;;\nesac\n`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

/** A tool in the place of `getfacl`, called as `getfacl -n -p -- <directories>`, that prints what it is given. */
function fakeAclTool(directory: string, listing: string | undefined): string {
  const path = join(directory, 'getfacl.sh');
  const body =
    listing === undefined
      ? 'exit 5\n'
      : `[ "$1" = "-n" ] && [ "$2" = "-p" ] && [ "$3" = "--" ] || exit 3\ncat <<'LISTING'\n${listing}LISTING\n`;
  writeFileSync(path, `#!/bin/sh\n${body}`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

Then(
  'the check of the access lists with {string} gives {string}',
  function (this: World, kind: string, verdict: string) {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'proof-out-'));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const plus = ' and getfacl that ';
    const [lister, reader] = kind.includes(plus) ? kind.split(plus) : [kind, undefined];
    const probe = lister === 'the real ls' ? undefined : fakeProbe(base, lister!);
    const entries = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
    const file = `# file: ${base}\n# owner: me\n# group: me\n`;
    const readers: Record<string, string | undefined> = {
      'finds no other account': file + entries,
      'finds another account that can write': file + entries.replace('group::', 'user:1002:rwx\ngroup::'),
      fails: undefined,
    };
    const acl =
      reader === 'is absent'
        ? join(base, 'absent')
        : reader === undefined
          ? undefined
          : fakeAclTool(base, readers[reader]);
    let outcome = 'accepted';
    try {
      requireNoAccessList([base], probe, acl, 1001);
    } catch (error) {
      const message = (error as Error).message;
      outcome = /could not be read/.test(message)
        ? 'refused as unreadable'
        : /lets another account into/.test(message)
          ? 'refused as open'
          : message;
    }
    assert.equal(outcome, verdict);
  },
);

Then(
  'the listing read as {string} leaves an access list unread: {string}',
  function (this: World, listing: string, verdict: string) {
    const listings: Record<string, string> = {
      'a Linux mode with a plus': 'drwx------+ 2 me me 4096 Dec  9 08:41 private\n',
      'a Linux mode without a plus': 'drwx------ 2 me me 4096 Dec  9 08:41 private\n',
      'a macOS directory with entries printed':
        'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share\n 0: group:everyone deny delete\n',
    };
    assert.equal(showsUnreadAccessList(listings[listing]!) ? 'yes' : 'no', verdict);
  },
);

Given('the directory of the proof is opened to everyone while the proof is derived', function (this: World) {
  admission(this).whileDeriving = () => chmodSync(dirname(this.state['proofOutput'] as string), 0o755);
});
