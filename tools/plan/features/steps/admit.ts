import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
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
import { dirname, join, relative } from 'node:path';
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
  'architect-os admit: usage: admit <define> <reviewed-plan> <policy> <decision> <specimens> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> [--out <specimens-out>] | admit auto <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen>; the first word selects the form: a Define file named proof or auto is written ./proof or ./auto\n';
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
      ...(world.state['evidenceRuntime'] === undefined
        ? {}
        : {
            env: { ARCHITECT_OS_RUNTIME_ROOT: world.state['evidenceRuntime'] as string },
          }),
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
    case 'the proof form with eight inputs':
      args = ['proof', ...args];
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

When('the host runs automatic admission', function (this: World) {
  const [define, proposal, policy, decision, , folder, worktree, target] = changedArguments(
    this,
    'measured specimens',
  );
  run(this, ['auto', define!, proposal!, policy!, decision!, folder!, worktree!, target!]);
});

Then('the issuer receives the derived proof without reading an exported file', function (this: World) {
  const state = admission(this);
  assert.equal(state.proofs.length, 1);
  assert.deepEqual(state.requests, [{ ...state.proofs[0], specimens: PROOF }]);
  assert.equal(state.code, 0, state.err);
});

When('the host exports a proof to {string}', function (this: World, place: string) {
  const item = sources(this);
  const root = join(item.root, 'runtime');
  const evidence = join(root, 'state', 'plan-evidence');
  for (const dir of [root, join(root, 'state')]) mkdirSync(dir, { mode: 0o700 });
  if (place !== 'missing evidence directory') mkdirSync(evidence, { mode: 0o700 });
  const absolute = join(evidence, 'specimens.json');
  this.state['evidenceRuntime'] = place === 'no runtime' ? undefined : root;
  this.state['exportedSpecimens'] = place === 'outside evidence' ? join(item.root, 'export.json') : absolute;
  const path =
    place === 'relative' ? relative(process.cwd(), absolute) : (this.state['exportedSpecimens'] as string);
  if (place === 'occupied') writeFileSync(absolute, 'operator notes', { mode: 0o600 });
  const [define, proposal, policy, decision, , folder, worktree, target] = changedArguments(
    this,
    'measured specimens',
  );
  run(this, ['proof', define!, proposal!, policy!, decision!, folder!, worktree!, target!, '--out', path]);
});

When('the host runs an export with {string}', function (this: World, shape: string) {
  const [define, proposal, policy, decision, , folder, worktree, target] = changedArguments(
    this,
    'measured specimens',
  );
  const args = ['proof', define!, proposal!, policy!, decision!, folder!, worktree!, target!];
  const output = join(sources(this).root, 'proof-output.json');
  if (shape === 'auto') args[0] = 'auto';
  args.push(shape === 'unknown option' ? '--output' : '--out', output);
  if (shape === 'extra positional') args.push('extra');
  run(this, args);
});

Then('the proof is saved as a new private file without issuing', function (this: World) {
  const state = admission(this);
  const path = this.state['exportedSpecimens'] as string;
  assert.equal(state.code, 0, state.err);
  assert.equal(state.proofs.length, 1);
  assert.equal(state.requests.length, 0);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), PROOF);
  assert.equal(readFileSync(path, 'utf8'), state.out);
  assert.equal(statSync(path).mode & 0o7777, 0o600);
});

Then('the rejected export produced no file', function (this: World) {
  assert.equal(existsSync(this.state['exportedSpecimens'] as string), false);
});

Then(
  'the occupied export still holds the operator notes and no receipt was requested',
  function (this: World) {
    const state = admission(this);
    assert.equal(readFileSync(this.state['exportedSpecimens'] as string, 'utf8'), 'operator notes');
    assert.equal(state.requests.length, 0);
  },
);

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
