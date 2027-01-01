import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  chownSync,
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
import { Given, Then, When } from '@cucumber/cucumber';
import type {
  AdmissionRequest,
  IssuedAdmission,
  NextAdmissionRequest,
  ProofRequest,
} from '@architect-os/sandbox/step-admission-issuer';
import { runEntry } from '../../../../packages/sandbox/features/fresh-entry.js';
import { Readable } from 'node:stream';
import { runAdmit } from '../../src/main.js';
import { AdmissionRefusal } from '@architect-os/sandbox/step-admission-issuer';
import { launcherIssuers } from '../../src/infrastructure/admission.js';
import { scenarioAuthority } from './authority-home.js';
import { requirePrivateOutputs, requireSealedAncestors } from '../../src/infrastructure/private-output.js';

const [ASTRA] = codexModels;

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
  nativeRoutes?: unknown[];
  /** The Steps whose specimen proof the issuer was asked to derive. */
  proofs: ProofRequest[];
  /** What happens on the host while the proof is derived. */
  whileDeriving?: () => void;
  refuseComparison?: boolean;
  failure?: () => never;
  /** How many times the entry asked for the approval the authority holds. */
  approvalReads: number;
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
    approvalReads: 0,
    out: '',
    err: '',
  };
  return world.state['admission'] as Admission;
};
/** Every call the entry made to an issuer, whatever it asked for. */
const calls = (state: Admission) =>
  state.requests.length + state.nextRequests.length + state.specimens.length + state.proofs.length;
const USAGE =
  'architect-os admit: usage: admit <define> <reviewed-plan> <policy> <specimens> <step-folder> <worktree> <target> | admit auto <define> <reviewed-plan> <policy> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <step-folder> <worktree> <target> [--out <new-output>] | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen> | admit native-specimen <specimen> <model> <sbx|docker>; the first word selects the form: a Define file named auto, proof or next is written ./auto, ./proof or ./next, and a target named --out ./--out\n';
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
  // The approved bundle, and `plan.md` beside it, outside the manifest whose digest it shows (journal, §282).
  assert.deepEqual(readdirSync(folder).sort(), [...Object.keys(preview.files), 'plan.md'].sort());
  assert.ok(
    readFileSync(join(folder, 'plan.md'), 'utf8').includes(
      '- Plan fingerprint (SHA-256): `' + preview.approval_sha256 + '`\n',
    ),
  );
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

/** What a refused writer of the authority left of what it created, from the deepest. */
const LEFT_BEHIND = ['/host/.config/architect-os/step-admission', '/host/.config/architect-os'];

Given(
  'the writer of the authority refuses with {string}, leaving two created names',
  function (this: World, code: string) {
    admission(this).failure = () => {
      throw new AdmissionRefusal(code, LEFT_BEHIND);
    };
  },
);

Then(
  'admit exits with {int}, the diagnostic {string}, then the two names left behind',
  function (this: World, code: number, diagnostic: string) {
    const state = admission(this);
    const left = LEFT_BEHIND.map((path) => `architect-os admit: left behind: ${path}\n`).join('');
    assert.deepEqual(
      { code: state.code, out: state.out, err: state.err, calls: calls(state) },
      { code, out: '', err: `architect-os admit: ${diagnostic}\n${left}`, calls: 1 },
    );
  },
);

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

/** The approval the authority of the scenario holds for the preview, as `plan approve` recorded it. */
const recordedApproval = (world: World) =>
  join(scenarioAuthority(world), `approval.${sources(world).preview.approval_sha256}.json`);

/**
 * The entry on these arguments, each issuer recording what it was asked and failing as the scenario set; the approval
 * is read and written by the production issuer, in the authority directory of the scenario home.
 */
function run(world: World, args: readonly string[]): void {
  const state = admission(world);
  const production = launcherIssuers();
  state.code = runAdmit(
    {
      argv: [process.execPath, 'admit', ...args],
      stdout: { write: (text) => (state.out += text) },
      stderr: { write: (text) => (state.err += text) },
    },
    {
      step: (request) => {
        state.requests.push(request);
        if (state.refuseComparison) throw new Error('ADMIT_SPECIMENS_DISAGREE');
        if (state.failure) state.failure();
        return ISSUED;
      },
      next: (request) => {
        state.nextRequests.push(request);
        if (state.failure) state.failure();
        return ISSUED;
      },
      specimen: (specimen, native) => {
        state.specimens.push(specimen);
        if (native) (state.nativeRoutes ??= []).push(native);
        if (state.failure) state.failure();
        return ISSUED;
      },
      proof: (request) => {
        state.proofs.push(request);
        state.whileDeriving?.();
        if (state.failure) state.failure();
        return PROOF;
      },
      // `admit` and its proof read no approval: the issuer alone does (journal, §172, decision 12).
      approval: (approval_sha256) => {
        state.approvalReads += 1;
        return production.approval(approval_sha256);
      },
      approve: production.approve,
    },
  );
}

function auto(world: World) {
  const { define, proposal, policy } = sources(world);
  return [
    process.execPath,
    'admit',
    'auto',
    define,
    proposal,
    policy,
    world.state['planFolder'] as string,
    '/the/worktree',
    '/the/target.json',
  ];
}

Then(
  'the auto form issues one receipt and an old selection of summaries is refused before the proof',
  function (this: World) {
    const run = (argv: string[]) => {
      const events: string[] = [];
      let out = '',
        err = '';
      const code = runAdmit(
        { argv, stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) } },
        {
          ...launcherIssuers(),
          proof: () => {
            events.push('proof');
            return PROOF;
          },
          step: (request) => {
            events.push('issue');
            assert.equal(request.specimens, PROOF);
            assert.equal(request.target, '/the/target.json');
            return ISSUED;
          },
        },
      );
      return { code, out, err, events };
    };
    const args = auto(this);
    // The selection of operator summaries was retired (journal §282): its command line is a usage error, read no further.
    for (const retired of [
      [...args, '--share-documents', '457:internal:deliver/delivery:-', '/host/summaries'],
      [...args, '--share-documents', '/host/summaries'],
    ]) {
      const refused = run(retired);
      assert.deepEqual([refused.code, refused.out, refused.events], [2, '', []]);
      assert.match(refused.err, /^architect-os admit: usage: /);
    }
    assert.deepEqual(run(args), {
      code: 0,
      out: JSON.stringify({ status: 'issued', step: sources(this).preview.manifest.step, ...ISSUED }) + '\n',
      err: '',
      events: ['proof', 'issue'],
    });
  },
);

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
    specimens,
    folder,
    '/the/worktree',
    '/the/target.json',
  ];
  const approval = recordedApproval(world);
  const recorded = () => JSON.parse(readFileSync(approval, 'utf8'));
  world.state['approvalAsRecorded'] = recorded();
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
    case 'no approval in the authority':
      rmSync(approval);
      break;
    case 'an approval that is not JSON':
      writeFileSync(approval, 'approve');
      break;
    case 'an approval for another preview':
      writeFileSync(approval, JSON.stringify({ ...recorded(), approval_sha256: 'a'.repeat(64) }));
      break;
    case 'an approval of another document':
      writeFileSync(approval, JSON.stringify({ ...recorded(), document_sha256: 'a'.repeat(64) }));
      break;
    case 'a rejected decision':
      writeFileSync(approval, JSON.stringify({ ...recorded(), decision: 'reject' }));
      break;
    case 'a version 1 approval': {
      const { decision, approval_sha256 } = recorded();
      writeFileSync(approval, JSON.stringify({ version: 1, decision, approval_sha256 }));
      break;
    }
    case 'the path of a decision file': {
      // What the operator was told to pass before §172, here a valid decision a session could have written.
      const decision = join(item.root, 'decision.json');
      writeFileSync(decision, JSON.stringify(recorded()));
      args = [...args.slice(0, 3), decision, ...args.slice(3)];
      break;
    }
    case 'no specimens':
      set(3, join(item.root, 'absent-specimens.json'));
      break;
    case 'specimens that are not JSON':
      writeFileSync(specimens, '[');
      break;
    case 'a relative folder':
      // A relative path that would resolve, from this process, to the very folder Plan materialized.
      set(4, relative(process.cwd(), folder));
      break;
    case 'a folder of another name': {
      const other = join(dirname(folder), 'other');
      renameSync(folder, other);
      set(4, other);
      break;
    }
    case 'a non-normalized folder':
      set(4, dirname(folder) + '/./delivery');
      break;
    case 'an absent folder':
      set(4, join(item.root, 'absent', 'delivery'));
      break;
    case 'a folder inside a checkout': {
      const inside = join(checkout(), 'intake', 'delivery');
      renameSync(folder, inside);
      set(4, inside);
      break;
    }
    case 'a folder linked into a checkout': {
      const inside = join(checkout(), 'intake', 'delivery');
      renameSync(folder, inside);
      mkdirSync(join(item.root, 'alias'));
      symlinkSync(inside, join(item.root, 'alias', 'delivery'));
      set(4, join(item.root, 'alias', 'delivery'));
      break;
    }
    case 'six arguments':
      args = args.slice(0, 6);
      break;
    case 'nine arguments':
      args = [...args, 'extra', 'more'];
      break;
    case 'an empty argument':
      set(6, '');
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
    case 'four arguments of another form':
      args = ['receipt', 'build-anchor', ASTRA, 'sbx'];
      break;
    case 'the native specimen without a backend':
      args = ['native-specimen', 'build-anchor', ASTRA];
      break;
    case 'the specimen form':
      args = ['specimen', 'build-anchor'];
      break;
    case 'the proof form with five inputs':
      args = ['proof', ...args.slice(0, 5)];
      break;
    case 'the proof form with an output and one more':
      args = ['proof', ...args.slice(0, 3), ...args.slice(4), '--out', join(item.root, 'out.json'), 'extra'];
      break;
    case 'the proof form with an empty output':
      args = ['proof', ...args.slice(0, 3), ...args.slice(4), '--out', ''];
      break;
    case 'nine arguments with the marker of the output':
      args = [...args, '--out', join(item.root, 'out.json')];
      break;
      break;
    case 'the proof form with an empty input':
      args = ['proof', item.define, item.proposal, item.policy, folder, '/the/worktree', ''];
      break;
    case 'the auto form with five inputs':
      args = ['auto', item.define, item.proposal, item.policy, folder, '/the/worktree'];
      break;
    case 'the auto form with an empty target':
      args = ['auto', item.define, item.proposal, item.policy, folder, '/the/worktree', ''];
      break;
    case 'the auto form with an output':
      args = ['auto', ...args.slice(0, 3), ...args.slice(4), '--out', join(item.root, 'out.json')];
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

Then(
  'the issuer was asked once, with the approval computed from the sources of the preview, and the entry read no approval',
  function (this: World) {
    const state = admission(this);
    // What `plan approve` recorded for this preview, read before the change of the scenario: both its digests come
    // from the sources, and the entry computes them again without the authority.
    const expected = this.state['approvalAsRecorded'];
    assert.ok(expected);
    const asked = [...state.requests, ...state.proofs];
    assert.equal(calls(state), 1);
    assert.equal(asked.length, 1);
    assert.ok(asked[0]!.plan, 'the issuer must receive the reviewed Plan');
    assert.deepEqual(asked[0]!.plan.approval, expected);
    assert.equal(state.approvalReads, 0);
    assert.equal(state.code, 0);
  },
);

When(
  /^the host runs admit (proof|auto) with "([^"]+)"$/,
  function (this: World, form: string, change: string) {
    // The inputs of the Step form without the operator's specimens file, after the word that chooses the form; the
    // command line of before §172 keeps the path of the decision after the policy.
    const args = changedArguments(this, change);
    const [define, proposal, policy] = args;
    const [folder, worktree, target] = args.slice(-3);
    const decision = args.length === 8 ? [args[3]!] : [];
    run(this, [form, define!, proposal!, policy!, ...decision, folder!, worktree!, target!]);
  },
);

Given('the comparison at issuance refuses the newly derived proof', function (this: World) {
  admission(this).refuseComparison = true;
});

Then('only the proof was requested', function (this: World) {
  assert.equal(admission(this).proofs.length, 1);
  assert.equal(calls(admission(this)), 1);
});

Then(
  'the issuer received the same approved Step for proof and receipt, with that proof in memory',
  function (this: World) {
    const state = admission(this);
    const request = {
      plan: approvedPlan(this),
      folder: this.state['planFolder'],
      worktree: '/the/worktree',
      target: '/the/target.json',
    };
    assert.deepEqual(state.proofs, [request]);
    assert.deepEqual(state.requests, [{ ...request, specimens: PROOF }]);
    assert.equal(state.proofs[0]!.plan, state.requests[0]!.plan);
    assert.equal(state.requests[0]!.specimens, PROOF);
    assert.equal(state.approvalReads, 0);
    assert.equal(calls(state), 2);
  },
);

Then('automatic admission reports only the refusal of the comparison', function (this: World) {
  const { code, out, err } = admission(this);
  assert.deepEqual(
    { code, out, err },
    { code: 2, out: '', err: 'architect-os admit: ADMIT_SPECIMENS_DISAGREE\n' },
  );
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

/**
 * The Plan the entry hands to the issuer for the preview of the scenario: its manifest, the approval the authority
 * holds (journal, §172) and its reviews.
 */
function approvedPlan(world: World) {
  const { manifest, independent_reviews: reviews } = sources(world).preview;
  const { define, proposal, reviewed_plan } = manifest.source_sha256;
  return {
    manifest,
    approval: JSON.parse(readFileSync(recordedApproval(world), 'utf8')),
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
  this.state['admitEntry'] = await runEntry(new URL('../../src/admit-cli.ts', import.meta.url), []);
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
  const [define, proposal, policy, , folder, worktree, target] = changedArguments(this, 'measured specimens');
  const { output, created, foreign } = proofOutput(this, place);
  this.state['proofOutput'] = created;
  const args = ['proof', define!, proposal!, policy!, folder!, worktree!, target!, '--out', output];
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

When(
  'the host runs the proof form of before §172 that kept the proof in a private directory',
  function (this: World) {
    // The command line of §200: the path of a decision after the policy, the output ninth, without its marker.
    const [define, proposal, policy, , folder, worktree, target] = changedArguments(
      this,
      'measured specimens',
    );
    const decision = join(sources(this).root, 'decision.json');
    writeFileSync(decision, JSON.stringify(this.state['approvalAsRecorded']));
    const { output, created } = proofOutput(this, 'a private directory');
    this.state['proofOutput'] = created;
    run(this, ['proof', define!, proposal!, policy!, decision, folder!, worktree!, target!, output]);
  },
);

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
    // What the superuser owns is refused to nobody: in its suite, the ancestor is first given to a third account, and
    // taken back before it is removed. Anyone may pass through it, so that only its owner is wrong.
    const owner = account === 0 ? account + 2 : account;
    chmodSync(base, 0o711);
    chownSync(base, owner, -1);
    this.cleanups.push(() => chownSync(base, account, -1));
    // The refusal names the first ancestor the other account does not own, with its owner and its mode.
    assert.throws(
      () => requirePrivateOutputs('OUTPUT', [path], account + 1),
      new Error(`unsafe ancestor of a private output: ${base} (owner ${owner}, mode 711)`),
    );
  },
);

Then(
  'the sealed ancestors of a private directory are every directory above it, the nearest first, up to the root',
  function (this: World) {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'proof-out-'));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const directory = join(base, 'private');
    mkdirSync(directory, { mode: 0o700 });
    const expected: string[] = [];
    for (let above = dirname(directory); ; above = dirname(above)) {
      expected.push(above);
      if (dirname(above) === above) break;
    }
    assert.deepEqual(requireSealedAncestors(directory, process.getuid!()), expected);
    assert.equal(expected[0], base);
    assert.equal(expected.at(-1), '/');
  },
);

Given('the directory of the proof is opened to everyone while the proof is derived', function (this: World) {
  admission(this).whileDeriving = () => chmodSync(dirname(this.state['proofOutput'] as string), 0o755);
});

When(
  'the host asks admit for a native specimen with model {string} and backend {string}',
  function (this: World, model: string, backend: string) {
    run(this, ['native-specimen', 'build-anchor', model, backend]);
  },
);
Then('admit issues the native specimen receipt with the declared model and backend', function (this: World) {
  const state = admission(this);
  assert.deepEqual(state.nativeRoutes, [{ provider: 'openai', model: ASTRA, backend: 'docker' }]);
  assert.deepEqual(state.specimens, ['build-anchor']);
  assert.equal(state.code, 0);
  assert.equal(calls(state), 1);
});
Then('admit refuses an invalid native specimen route before issuance', function (this: World) {
  const state = admission(this);
  assert.equal(state.code, 2);
  assert.equal(calls(state), 0);
  assert.equal(state.out, '');
  assert.equal(state.err, 'architect-os admit: ADMIT_NATIVE_SPECIMEN_ROUTE_INVALID\n');
});
