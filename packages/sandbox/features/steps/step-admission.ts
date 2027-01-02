import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { mock } from 'node:test';
import { Then } from '@cucumber/cucumber';
import {
  digestFiles,
  freezeStepLauncher,
  issuedSpecimenRouteSchema,
  nativeSpecimenRouteSchema,
  parseSealedStepAdmission,
  parseStepAdmissionPayload,
  readStepAdmission,
  requireStepAdmission,
  sameFileDigests,
  stepAdmissionAuthority,
  type StepAdmissionSubject,
} from '../../src/step-admission.js';
import { secondSpelling } from '../second-spelling.js';
import { admittedFixture } from './admission-fixture.js';

const [, SOL] = codexModels;

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function subject(): StepAdmissionSubject {
  const launcher = Object.fromEntries(
    ['code', 'scout', 'review'].flatMap((tool) => {
      const prompt = 'prompts/' + (tool === 'code' ? 'build' : tool) + '.md';
      const definition = fs.readFileSync(new URL('../../' + tool + '.json', import.meta.url), 'utf8');
      return [
        [tool + '.json', definition],
        [prompt, 'Evaluate ' + tool],
      ];
    }),
  );
  const session = { model: 'build-model', effort: 'medium' as const, limitSeconds: 30 };
  return {
    name: 'step-a',
    worktree: '/fixture/project',
    inputs: { 'proposal.md': 'Approved proposal', 'define.md': 'Approved scope' },
    tree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
    step: {
      build: session,
      scouts: [{ ...session, name: 'scope', model: 'scout-model' }],
      reviews: [{ ...session, name: 'design', model: 'review-model' }],
      parallel: 1,
      checks: [],
    },
    launcher,
    define_sha256: sha('Define'),
    proposal_sha256: sha('proposal'),
    reviewed_plan_sha256: sha('reviewed Plan'),
  };
}

function approval() {
  const original = subject();
  const receipt = admittedFixture(original);
  const review = {
    drafter: { provider: 'openai' as const, model: 'fixture-author' },
    reviewer: { provider: 'google' as const, model: 'fixture-reviewer' },
    status: 'clear' as const,
  };
  return {
    original: {
      ...original,
      approval_sha256: receipt.payload.approval.approval_sha256,
      define_review: review,
      plan_review: review,
    },
    receipt,
  };
}

Then('Step admission refuses a receipt without a delivery target', function () {
  const { original, receipt } = approval();
  const payloadWithoutTarget = { ...receipt.payload } as Record<string, unknown>;
  delete payloadWithoutTarget['target'];
  const withoutTarget = {
    version: 1,
    approved_sha256: sha(JSON.stringify(payloadWithoutTarget)),
    payload: payloadWithoutTarget,
  };
  assert.throws(() => requireStepAdmission(withoutTarget, original));
});

Then('the Step admission matches the approved tree, digests and role models', function () {
  const { original, receipt } = approval();
  let approved: string | undefined;
  assert.doesNotThrow(() => {
    approved = requireStepAdmission(receipt, original);
  }, 'The approved Step receipt must be admitted');
  assert.equal(approved, receipt.approved_sha256);
});

Then('Step admission refuses a changed {string}', function (field: string) {
  const { original, receipt } = approval();
  const changedReview = {
    ...original.define_review,
    reviewer: { provider: 'google' as const, model: 'revised-reviewer' },
  };
  const stale: Record<string, Partial<StepAdmissionSubject>> = {
    'step name': { name: 'step-b' },
    worktree: { worktree: '/fixture/other' },
    commit: { tree: { ...original.tree, commit: 'c'.repeat(40) } },
    tree: { tree: { ...original.tree, tree: 'd'.repeat(40) } },
    'clean flag': { tree: { ...original.tree, clean: false } },
    'input bytes': { inputs: { ...original.inputs, 'define.md': 'Revised scope' } },
    'launcher bytes': { launcher: { ...original.launcher, 'profiles/build.json': '{}' } },
    'approved manifest': { approval_sha256: sha('other approval') },
    'Define digest': { define_sha256: sha('other Define') },
    'proposal digest': { proposal_sha256: sha('other proposal') },
    'reviewed Plan': { reviewed_plan_sha256: sha('other review') },
    'Define review': { define_review: changedReview },
    'Plan review': { plan_review: changedReview },
    'missing review': { step: { ...original.step, reviews: [] } },
    'renamed scout': {
      step: { ...original.step, scouts: [{ ...original.step.scouts[0]!, name: 'references' }] },
    },
    'build model': {
      step: {
        ...original.step,
        build: { ...original.step.build, provider: 'anthropic', model: 'other-model' },
      },
    },
  };
  assert.ok(Object.hasOwn(stale, field));
  const specimenMismatch = field === 'renamed scout' || field === 'build model';
  assert.throws(() => requireStepAdmission(receipt, { ...original, ...stale[field] }), {
    message: specimenMismatch ? 'STEP_ADMISSION_SPECIMENS_REQUIRED' : 'STEP_ADMISSION_EVIDENCE_MISMATCH',
  });
});

Then(
  'Step admission refuses approved manifest field {string} for a different input',
  function (field: string) {
    const original = subject();
    const { manifest } = admittedFixture(original).payload;
    if (field === 'step') manifest.step = 'step-b';
    else if (field === 'files')
      manifest.files_sha256 = { ...manifest.files_sha256, 'define.md': sha('other scope') };
    else {
      assert.ok(Object.hasOwn(manifest.source_sha256, field));
      manifest.source_sha256[field] = sha('other source');
    }
    const receipt = admittedFixture(original, manifest);
    assert.throws(() => requireStepAdmission(receipt, original), {
      message: 'STEP_ADMISSION_EVIDENCE_MISMATCH',
    });
  },
);

Then('Step admission accepts reverse-ordered file digest keys', function () {
  const original = subject();
  const { manifest } = admittedFixture(original).payload;
  manifest.files_sha256 = Object.fromEntries(Object.entries(manifest.files_sha256).reverse());
  const receipt = admittedFixture(original, manifest);
  assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
});

Then(
  /^the file digests (\{.*\}) and (\{.*\}) are (the same|different)$/,
  function (left: string, right: string, verdict: string) {
    const tables = [left, right].map((text) => JSON.parse(text) as Record<string, string>);
    assert.equal(sameFileDigests(tables[0]!, tables[1]!), verdict === 'the same');
  },
);

Then("the Step authority is located in the operating-system user's configuration directory", function () {
  assert.equal(
    stepAdmissionAuthority(),
    join(fs.realpathSync.native(userInfo().homedir), '.config', 'architect-os', 'step-admission'),
  );
});

// Synthetic authorities only. A newly issued Plan is always V2; existing V1 receipts still parse.
Then(
  'a V1 or V2 receipt is admitted with its own folder, and one that still carries the retired selection of summaries is refused',
  function () {
    const { original, receipt } = approval();
    const legacy = parseStepAdmissionPayload(receipt.payload);
    // A V2 approval binds the bytes of plan.md, which the folder holds beside the bundle (journal, §282).
    const withDocument = { ...original, inputs: { ...original.inputs, 'plan.md': '# Plan: fixture\n' } };
    const current = parseStepAdmissionPayload(admittedFixture(withDocument).payload);
    assert.equal(current.approval.version, 2);
    assert.equal(current.approval.approval_sha256, legacy.approval.approval_sha256);
    const envelope = (subject: object) => ({
      version: 1,
      payload: subject,
      approved_sha256: sha(JSON.stringify(subject)),
    });
    for (const [subject, folder] of [
      [legacy, original],
      [current, withDocument],
    ] as const) {
      const sealed = envelope(subject);
      assert.equal(requireStepAdmission(sealed, folder), sealed.approved_sha256);
      assert.deepEqual(parseSealedStepAdmission(sealed), sealed);
    }
    // The document is the one approved, or the receipt is not the folder's: absent, another, or one a V1 never bound.
    const anotherDocument = {
      ...withDocument,
      inputs: { ...withDocument.inputs, 'plan.md': '# Plan: other\n' },
    };
    for (const [subject, folder] of [
      [current, original],
      [current, anotherDocument],
      [legacy, withDocument],
    ] as const)
      assert.throws(
        () => requireStepAdmission(envelope(subject), folder),
        /STEP_ADMISSION_EVIDENCE_MISMATCH/,
      );
    // The shape a receipt sealed before journal §282 gave the operator's selection, its own seal recomputed: the
    // strict schema of the payload has no such key, so neither Step, Deliver nor the issuer of a next pass reads it.
    const retired = envelope({
      ...current,
      publication: {
        version: 1,
        directory: '/fixture/extracts',
        audience: {
          target_sha256: current.target.sha256,
          repository: current.target.repository,
          id: 12,
          visibility: 'private',
          base: current.target.destination,
          work: 'aos/step-a',
          trial: null,
        },
        digests: { 'intent.md': sha('i'), 'spec.md': sha('s'), 'plan.md': sha('p') },
        consent_sha256: sha('consent'),
      },
    });
    assert.equal(parseSealedStepAdmission(retired), undefined);
    assert.throws(() => parseStepAdmissionPayload(retired.payload), /publication/);
    assert.throws(() => requireStepAdmission(retired, withDocument), /publication/);
  },
);

function withReceipt(check: (file: string, directory: string, worktree: string) => void) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'aos-admission-fixture-')));
  try {
    const directory = join(root, 'authority');
    const worktree = join(root, 'worktree');
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.mkdirSync(worktree, { mode: 0o700 });
    const file = join(directory, 'receipt.json');
    fs.writeFileSync(file, JSON.stringify({ subject: 'é', reviewed: true }), { mode: 0o600 });
    check(file, directory, worktree);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

Then('the Step host reads private UTF-8 authority bytes through a single protected descriptor', function () {
  withReceipt((file, directory, worktree) => {
    const opened = mock.method(fs, 'openSync');
    const closed = mock.method(fs, 'closeSync');
    syncBuiltinESMExports();
    try {
      assert.deepEqual(readStepAdmission(file, worktree, directory), { subject: 'é', reviewed: true });
      assert.equal(opened.mock.calls.length, 1);
      const call = opened.mock.calls[0]!;
      assert.deepEqual(call.arguments, [
        file,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      ]);
      assert.deepEqual(
        closed.mock.calls.map(({ arguments: args }) => args),
        [[call.result]],
      );
    } finally {
      opened.mock.restore();
      closed.mock.restore();
      syncBuiltinESMExports();
    }
  });
});

Then('the Step authority reader refuses {string}', function (condition: string) {
  withReceipt((file, directory, worktree) => {
    let path: string | undefined = file;
    let candidate = worktree;
    let restore = () => {};
    switch (condition) {
      case 'missing path':
        path = undefined;
        break;
      case 'relative path':
        path = 'receipt.json';
        break;
      case 'different parent':
        path = join(worktree, 'receipt.json');
        break;
      case 'worktree authority':
        candidate = directory;
        break;
      // The same directories under another string: only their identity puts the authority in the worktree.
      case 'worktree authority, named by its second spelling':
        ({ spelling: candidate, restore } = secondSpelling(directory));
        break;
      case 'authority inside the worktree, named by its second spelling':
        ({ spelling: candidate, restore } = secondSpelling(dirname(directory)));
        break;
      case 'worktree under the authority':
        candidate = join(directory, 'worktree');
        fs.mkdirSync(candidate, { mode: 0o700 });
        break;
      case 'shared directory':
        fs.chmodSync(directory, 0o750);
        break;
      case 'shared receipt':
        fs.chmodSync(file, 0o640);
        break;
      case 'extra hard link':
        fs.linkSync(file, join(directory, 'copy'));
        break;
      case 'directory receipt':
        fs.unlinkSync(file);
        fs.mkdirSync(file, { mode: 0o700 });
        break;
      case 'oversized receipt':
        fs.truncateSync(file, 1024 * 1024 + 1);
        break;
      case 'invalid UTF-8':
        fs.writeFileSync(file, Buffer.from([34, 255, 34]));
        break;
      case 'invalid JSON':
        fs.writeFileSync(file, '{');
        break;
      default:
        assert.fail(condition);
    }
    try {
      assert.throws(
        () => readStepAdmission(path, candidate, directory),
        condition === 'invalid UTF-8'
          ? TypeError
          : condition === 'invalid JSON'
            ? SyntaxError
            : { message: 'STEP_ADMISSION_REQUIRED' },
      );
    } finally {
      restore();
    }
  });
});

Then('an authority receipt of {int} bytes is {string}', function (size: number, decision: string) {
  withReceipt((file, directory, worktree) => {
    const encoded = '[]'.padEnd(size, ' ');
    fs.writeFileSync(file, encoded);
    if (decision === 'accepted') assert.deepEqual(readStepAdmission(file, worktree, directory), []);
    else {
      assert.equal(decision, 'refused');
      assert.throws(() => readStepAdmission(file, worktree, directory), {
        message: 'STEP_ADMISSION_REQUIRED',
      });
    }
  });
});

Then('the frozen Step launcher is a private read-only snapshot with its original file layout', function () {
  withReceipt((_file, _directory, worktree) => {
    const files = { 'prompts/build.md': 'Préparer', 'profiles/builder.json': '{}' };
    const write = mock.method(fs, 'writeFileSync');
    syncBuiltinESMExports();
    let copy: ReturnType<typeof freezeStepLauncher> | undefined;
    try {
      copy = freezeStepLauncher(files, worktree);
      assert.ok(copy, 'a frozen launcher must be returned');
      assert.equal(typeof copy.dispose, 'function', 'the frozen launcher must be disposable');
      assert.match(basename(copy.dir), /^aos-launcher-[a-zA-Z0-9]{6}$/);
      for (const call of write.mock.calls) assert.deepEqual(call.arguments[2], { mode: 0o400, flag: 'wx' });
      assert.deepEqual(fs.readdirSync(copy.dir).sort(), ['profiles', 'prompts']);
      assert.equal(fs.statSync(copy.dir).mode & 0o777, 0o700);
      for (const [name, text] of Object.entries(files)) {
        const file = join(copy.dir, name);
        assert.equal(fs.readFileSync(file, 'utf8'), text);
        assert.equal(fs.statSync(file).mode & 0o777, 0o400);
      }
    } finally {
      write.mock.restore();
      syncBuiltinESMExports();
      if (typeof copy?.dispose === 'function') copy.dispose();
    }
    assert.ok(copy);
    assert.equal(fs.existsSync(copy.dir), false);
    copy.dispose();
  });
});

Then('the Step authority rejects a descriptor with {string} and closes it', function (observation: string) {
  withReceipt((file, directory, worktree) => {
    const stat = fs.fstatSync;
    const reported = mock.method(fs, 'fstatSync', (fd: number) => {
      const metadata = stat(fd);
      if (observation === 'other file owner') metadata.uid += 1;
      else if (observation === 'grew during read') metadata.size -= 1;
      else if (observation === 'shrank during read') metadata.size += 1;
      else assert.fail(observation);
      return metadata;
    });
    const closed = mock.method(fs, 'closeSync');
    const read = mock.method(fs, 'readSync');
    syncBuiltinESMExports();
    try {
      assert.throws(() => readStepAdmission(file, worktree, directory), {
        message: 'STEP_ADMISSION_REQUIRED',
      });
      assert.ok(read.mock.calls.every(({ arguments: args }) => Number(Array.from(args).at(3)) > 0));
      assert.equal(reported.mock.calls.length, 1);
      assert.deepEqual(
        closed.mock.calls.map((call) => call.arguments[0]),
        [reported.mock.calls[0]!.arguments[0]],
      );
    } finally {
      reported.mock.restore();
      read.mock.restore();
      closed.mock.restore();
      syncBuiltinESMExports();
    }
  });
});

Then(
  'Step authority refuses parent observation {string} before opening the receipt',
  function (observation: string) {
    withReceipt((file, directory, worktree) => {
      // What the floor reads of the authority itself (`lstat`, never `stat`: no link is followed); the identity of a
      // place is read apart, in `bigint`, and is left as the system gives it.
      const stat = fs.lstatSync;
      const reported = mock.method(fs, 'lstatSync', (path: fs.PathLike, options?: fs.StatOptions) => {
        const metadata = stat(path, options);
        if (path === directory && metadata !== undefined && options?.bigint !== true) {
          if (observation === 'wrong owner') (metadata as fs.Stats).uid += 1;
          else if (observation === 'not directory') metadata.isDirectory = () => false;
          else assert.fail(observation);
        }
        return metadata;
      });
      const opened = mock.method(fs, 'openSync');
      syncBuiltinESMExports();
      try {
        assert.throws(() => readStepAdmission(file, worktree, directory), {
          message: 'STEP_ADMISSION_REQUIRED',
        });
        assert.equal(opened.mock.callCount(), 0);
      } finally {
        reported.mock.restore();
        opened.mock.restore();
        syncBuiltinESMExports();
      }
    });
  },
);

Then('the frozen launcher cleans its temporary directory after {string}', function (condition: string) {
  withReceipt((_file, _directory, worktree) => {
    const created = mock.method(fs, 'mkdtempSync');
    const full = new Error('fixture storage full');
    const failed =
      condition === 'storage failure'
        ? mock.method(fs, 'writeFileSync', () => {
            throw full;
          })
        : undefined;
    syncBuiltinESMExports();
    const restores: (() => void)[] = [];
    try {
      const temporary = fs.realpathSync.native(tmpdir());
      const spelled =
        condition === 'copy inside worktree, named by its second spelling'
          ? secondSpelling(temporary)
          : undefined;
      restores.push(spelled?.restore ?? (() => {}));
      // An absent worktree cannot be read: nothing says the copy is apart from it.
      const parent =
        condition === 'copy inside worktree'
          ? temporary
          : condition === 'worktree that does not exist'
            ? join(worktree, 'absent')
            : (spelled?.spelling ?? worktree);
      const name = condition === 'noncanonical file name' ? 'prompts//build.md' : 'prompts/build.md';
      const files = { 'code.json': '{}', [name]: 'Build.' };
      assert.throws(
        () => freezeStepLauncher(files, parent),
        condition === 'storage failure' ? (error) => error === full : { message: 'STEP_ADMISSION_REQUIRED' },
      );
      const dir = created.mock.calls[0]?.result;
      assert.equal(typeof dir, 'string');
      assert.equal(fs.existsSync(dir as string), false);
    } finally {
      for (const restore of restores) restore();
      created.mock.restore();
      failed?.mock.restore();
      syncBuiltinESMExports();
      for (const { result } of created.mock.calls) {
        if (typeof result === 'string') fs.rmSync(result, { recursive: true, force: true });
      }
    }
  });
});

Then('a build-only Step admission verifies using only the build launcher files', function () {
  const original = subject();
  const minimal = {
    ...original,
    step: { ...original.step, scouts: [], reviews: [] },
    launcher: {
      'code.json': original.launcher['code.json']!,
      'prompts/build.md': original.launcher['prompts/build.md']!,
    },
  };
  const receipt = admittedFixture(minimal);
  assert.equal(requireStepAdmission(receipt, minimal), receipt.approved_sha256);
});

Then('Step admission rejects a missing input value when an empty file was approved', function () {
  const baseline = { ...subject(), inputs: { 'brief.md': '' } };
  const receipt = admittedFixture(baseline);
  assert.equal(requireStepAdmission(receipt, baseline), receipt.approved_sha256);
  const incomplete = { 'brief.md': undefined } as unknown as Readonly<Record<string, string>>;
  assert.throws(() => requireStepAdmission(receipt, { ...baseline, inputs: incomplete }));
});

function replayEvidence(discrepancy?: string) {
  const original = subject();
  const receipt = admittedFixture(original);
  const cases = [
    {
      id: 'complete',
      input_sha256: sha('complete submission'),
      expected: { verdict: 'pass', findings: [] as string[] },
    },
    {
      id: discrepancy === 'duplicate case ID' ? 'complete' : 'missing',
      input_sha256: sha('missing field'),
      expected: { verdict: 'refuse', findings: ['field required'] },
    },
  ];
  const proof = {
    ...receipt.payload.specimens[0]!,
    results: cases.map((item) => ({ ...item, observed: structuredClone(item.expected) })),
    cases_sha256: sha(JSON.stringify(cases)),
  };
  switch (discrepancy) {
    case undefined:
    case 'duplicate case ID':
      break;
    case 'changed case digest':
      proof.cases_sha256 = sha('other replay suite');
      break;
    case 'different verdict':
      proof.results[1]!.observed.verdict = 'pass';
      break;
    case 'different findings':
      proof.results[1]!.observed.findings = [];
      break;
    case 'different model route':
      proof.model.provider = 'google';
      break;
    case 'different prompt':
      proof.prompt_sha256 = sha('other prompt');
      break;
    default:
      assert.fail(discrepancy);
  }
  const payload = { ...receipt.payload, specimens: [proof, ...receipt.payload.specimens.slice(1)] };
  return { receipt: { ...receipt, payload, approved_sha256: sha(JSON.stringify(payload)) }, original };
}

Then('Step admission accepts a specimen with successful pass and refuse replays', function () {
  const { receipt, original } = replayEvidence();
  assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
});

Then('Step admission refuses a specimen with {string}', function (discrepancy: string) {
  const { receipt, original } = replayEvidence(discrepancy);
  assert.throws(() => requireStepAdmission(receipt, original), {
    message: 'STEP_ADMISSION_SPECIMENS_REQUIRED',
  });
});

Then(
  "Step admission admits a receipt whose reviews are by their drafters' provider and other models",
  function () {
    const original = subject();
    const receipt = admittedFixture(original);
    const proof = receipt.payload;
    for (const { review } of [proof.define, proof.plan]) review.reviewer.provider = review.drafter.provider;
    receipt.approved_sha256 = sha(JSON.stringify(proof));
    assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
  },
);

Then('Step admission rejects receipt discrepancy {string}', function (discrepancy: string) {
  const original = subject();
  const receipt = admittedFixture(original);
  const proof = receipt.payload;
  const review = proof.define.review;
  let schemaError = false;
  switch (discrepancy) {
    case 'changed approval digest':
      break;
    case 'changed Step name':
      proof.step = 'different-step';
      break;
    case 'changed manifest approval':
      proof.approval.approval_sha256 = sha('other manifest');
      break;
    case 'changed input hashes':
      proof.inputs_sha256['define.md'] = sha('updated Define');
      break;
    case 'different Define for Plan':
      proof.plan.define_sha256 = sha('other Define');
      break;
    case 'shared review model':
      review.reviewer.model = review.drafter.model;
      schemaError = true;
      break;
    case 'prefixed oracle digest':
      proof.specimens[0]!.oracle_sha256 = '!' + proof.specimens[0]!.oracle_sha256;
      schemaError = true;
      break;
    case 'suffixed oracle digest':
      proof.specimens[0]!.oracle_sha256 += '!';
      schemaError = true;
      break;
    default:
      assert.fail(discrepancy);
  }
  receipt.approved_sha256 =
    discrepancy === 'changed approval digest'
      ? sha('different approved payload')
      : sha(JSON.stringify(proof));
  assert.throws(
    () => requireStepAdmission(receipt, original),
    schemaError ? { name: 'ZodError' } : { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );
});

Then(
  'Step authority rejects a changed canonical {string} before opening the receipt',
  function (location: string) {
    withReceipt((file, directory, worktree) => {
      // The reader resolves with the system's realpath, which gives the case of the disk (`realpathSync.native`).
      const realpath = fs.realpathSync.native;
      const expected = location === 'directory' ? directory : file;
      const observed = mock.method(fs.realpathSync, 'native', (path: fs.PathLike) =>
        path === expected ? expected + '-renamed' : realpath(path),
      );
      const opened = mock.method(fs, 'openSync');
      syncBuiltinESMExports();
      try {
        assert.throws(() => readStepAdmission(file, worktree, directory), {
          message: 'STEP_ADMISSION_REQUIRED',
        });
        assert.equal(opened.mock.callCount(), 0);
      } finally {
        observed.mock.restore();
        opened.mock.restore();
        syncBuiltinESMExports();
      }
    });
  },
);

Then('Step authority refuses a platform without a user identity', function () {
  withReceipt((file, directory, worktree) => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getuid');
    const stat = mock.method(fs, 'statSync');
    syncBuiltinESMExports();
    try {
      Object.defineProperty(process, 'getuid', { value: undefined, configurable: true });
      assert.throws(() => readStepAdmission(file, worktree, directory), {
        message: 'STEP_ADMISSION_REQUIRED',
      });
      assert.equal(stat.mock.callCount(), 0);
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
      if (descriptor) Object.defineProperty(process, 'getuid', descriptor);
      else Reflect.deleteProperty(process, 'getuid');
    }
  });
});

Then(
  'only the local backend can authorize a workstation specimen and carry a local policy digest',
  function () {
    const docker = { provider: 'openai', model: SOL, backend: 'docker' };
    const responses = { ...docker, backend: 'responses' };
    assert.deepEqual(nativeSpecimenRouteSchema.parse(docker), docker);
    assert.equal(nativeSpecimenRouteSchema.safeParse(responses).success, false);
    assert.deepEqual(issuedSpecimenRouteSchema.parse(responses), responses);
    assert.equal(issuedSpecimenRouteSchema.safeParse({ ...docker, backend: 'retired' }).success, false);
    const s = subject();
    s.step.build = { provider: 'openai', model: SOL, effort: 'high', limitSeconds: 90 };
    const { payload } = admittedFixture({ ...s, step: { ...s.step, scouts: [], reviews: [] } });
    const proof = payload.specimens[0]!;
    Object.assign(proof, { native_backend: 'responses', native_client_sha256: sha('client') });
    assert.throws(() => parseStepAdmissionPayload(payload), { name: 'ZodError' });
    Reflect.deleteProperty(proof, 'host_policy_sha256');
    assert.equal(parseStepAdmissionPayload(payload).specimens[0]!.native_backend, 'responses');
  },
);

Then(
  'the host checks the subscription builder and each separate reader provider against the receipt',
  function () {
    const s = subject();
    s.step.build = { provider: 'openai', model: SOL, effort: 'high', limitSeconds: 90 };
    const receipt = admittedFixture(s);
    assert.equal(requireStepAdmission(receipt, s), receipt.approved_sha256);
    // A local proof names Docker and the decision it was made under.
    {
      const local = structuredClone(receipt);
      const build = local.payload.specimens.find((row) => row.role === 'build')!;
      build.native_backend = 'docker';
      local.approved_sha256 = sha(JSON.stringify(parseStepAdmissionPayload(local.payload)));
      assert.equal(requireStepAdmission(local, s), local.approved_sha256);
      Reflect.deleteProperty(build, 'host_policy_sha256');
      assert.throws(() => parseStepAdmissionPayload(local.payload), { name: 'ZodError' });
      Object.assign(build, { native_backend: 'retired', host_policy_sha256: 'b'.repeat(64) });
      assert.throws(() => parseStepAdmissionPayload(local.payload), { name: 'ZodError' });
    }
    const legacy = structuredClone(receipt);
    Object.assign(
      legacy.payload.specimens.find((row) => row.role.startsWith('review:'))!,
      {
        native_backend: 'docker',
        host_policy_sha256: 'b'.repeat(64),
      },
    );
    legacy.approved_sha256 = sha(JSON.stringify(parseStepAdmissionPayload(legacy.payload)));
    assert.throws(() => requireStepAdmission(legacy, s), { message: 'STEP_ADMISSION_SPECIMENS_REQUIRED' });
    const missing = structuredClone(receipt);
    const unnamed = missing.payload.specimens.find((row) => row.role === 'build')!;
    delete unnamed.native_backend;
    Reflect.deleteProperty(unnamed, 'host_policy_sha256');
    missing.approved_sha256 = sha(JSON.stringify(missing.payload));
    assert.throws(() => requireStepAdmission(missing, s), { message: 'STEP_ADMISSION_SPECIMENS_REQUIRED' });
    for (const row of receipt.payload.specimens) {
      const other = structuredClone(receipt);
      other.payload.specimens.find((x) => x.role === row.role)!.model.provider =
        row.role === 'build' ? 'anthropic' : 'openai';
      other.approved_sha256 = sha(JSON.stringify(other.payload));
      assert.throws(() => requireStepAdmission(other, s), { message: 'STEP_ADMISSION_SPECIMENS_REQUIRED' });
    }
  },
);

/** The review specimen of the fixture, changed by one discrepancy (R2): its cases must attest criteria statuses. */
function reviewReplay(discrepancy?: string) {
  const original = subject();
  const receipt = admittedFixture(original);
  const index = receipt.payload.specimens.findIndex(({ role }) => role.startsWith('review:'));
  assert.ok(index > 0, 'the fixture subject has a review');
  const statuses = [
    { id: 'AC-001', status: 'met' },
    { id: 'AC-002', status: 'unmet' },
    { id: 'AC-003', status: 'not_established' },
  ];
  const cases: { id: string; input_sha256: string; expected: Record<string, unknown> }[] = [
    {
      id: 'criteria',
      input_sha256: sha('a change that meets AC-001 only'),
      expected:
        discrepancy === 'no case with criteria'
          ? { verdict: 'refuse', findings: ['AC-002'] }
          : { verdict: 'refuse', findings: ['AC-002'], criteria: statuses },
    },
  ];
  // A proof may hold cases without criteria beside the one that attests them: one is enough.
  if (discrepancy === 'a case without criteria beside it')
    cases.push({
      id: 'plain',
      input_sha256: sha('a change without criteria'),
      expected: { verdict: 'pass', findings: [] },
    });
  if (discrepancy?.startsWith('the criterion id '))
    (cases[0]!.expected['criteria'] as { id: string }[])[0]!.id = discrepancy.slice(
      'the criterion id '.length,
    );
  const proof = {
    ...receipt.payload.specimens[index]!,
    results: cases.map((item) => ({
      ...item,
      observed: structuredClone(item.expected) as Record<string, unknown>,
    })),
    cases_sha256: sha(JSON.stringify(cases)),
  };
  switch (discrepancy) {
    case undefined:
    case 'no case with criteria':
    case 'a case without criteria beside it':
      break;
    case 'the criterion id xAC-001':
    case 'the criterion id AC-001x':
    case 'the criterion id AC-':
      break;
    case 'different criterion status':
      proof.results[0]!.observed['criteria'] = [statuses[0], { id: 'AC-002', status: 'met' }];
      break;
    case 'missing observed criteria':
      delete proof.results[0]!.observed['criteria'];
      break;
    default:
      assert.fail(discrepancy);
  }
  const specimens = receipt.payload.specimens.map((item, at) => (at === index ? proof : item));
  const payload = { ...receipt.payload, specimens };
  return { receipt: { ...receipt, payload, approved_sha256: sha(JSON.stringify(payload)) }, original };
}

Then('Step admission accepts a review specimen whose criteria statuses replay', function () {
  const { receipt, original } = reviewReplay();
  assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
});

Then('Step admission refuses a review specimen with {string}', function (discrepancy: string) {
  const { receipt, original } = reviewReplay(discrepancy);
  assert.throws(() => requireStepAdmission(receipt, original), {
    message: 'STEP_ADMISSION_SPECIMENS_REQUIRED',
  });
});

Then('Step admission accepts a review specimen with {string}', function (variant: string) {
  const { receipt, original } = reviewReplay(variant);
  assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
});

Then('Step admission does not parse a review specimen with {string}', function (variant: string) {
  const { receipt, original } = reviewReplay(variant);
  assert.throws(() => requireStepAdmission(receipt, original), { name: 'ZodError' });
});

// O.3d: the proof of a review by dimension attests the rubric that review receives.
function byDimension(): StepAdmissionSubject {
  const base = subject();
  return {
    ...base,
    step: {
      ...base.step,
      reviews: [
        { ...base.step.reviews[0]!, name: 'secure', dimension: 'security' },
        { ...base.step.reviews[0]!, name: 'whole', dimension: 'general' },
      ],
    },
    launcher: { ...base.launcher, 'rubrics/security.json': 'Security rubric' },
  };
}

Then('Step admission accepts a review by dimension whose proof attests its rubric', function () {
  const original = byDimension();
  const receipt = admittedFixture(original);
  assert.equal(
    receipt.payload.specimens.find((s) => s.role === 'review:secure')!.rubric_sha256,
    sha('Security rubric'),
  );
  assert.equal('rubric_sha256' in receipt.payload.specimens.find((s) => s.role === 'review:whole')!, false);
  assert.equal(requireStepAdmission(receipt, original), receipt.approved_sha256);
});

Then('Step admission refuses a review by dimension whose proof has {string}', function (discrepancy: string) {
  const original = byDimension();
  const receipt = admittedFixture(original);
  const secure = receipt.payload.specimens.find((s) => s.role === 'review:secure')! as Record<
    string,
    unknown
  >;
  const whole = receipt.payload.specimens.find((s) => s.role === 'review:whole')! as Record<string, unknown>;
  switch (discrepancy) {
    case 'no rubric':
      delete secure['rubric_sha256'];
      break;
    case 'another rubric':
      secure['rubric_sha256'] = sha('Another rubric');
      break;
    case 'a rubric for a review without one': {
      // In the order of the schema, on which the digest of the receipt is taken.
      const { role, model, prompt_sha256, oracle_sha256, cases_sha256, results } = { ...whole };
      for (const key of Object.keys(whole)) delete whole[key];
      Object.assign(whole, { role, model, prompt_sha256, rubric_sha256: sha('Security rubric') });
      Object.assign(whole, { oracle_sha256, cases_sha256, results });
      break;
    }
    default:
      assert.fail(discrepancy);
  }
  const payload = receipt.payload;
  assert.throws(
    () => requireStepAdmission({ ...receipt, approved_sha256: sha(JSON.stringify(payload)) }, original),
    { message: 'STEP_ADMISSION_SPECIMENS_REQUIRED' },
  );
});

Then('parseSealedStepAdmission accepts a valid sealed Step receipt', function () {
  const { receipt } = approval();
  assert.deepEqual(parseSealedStepAdmission(receipt), receipt);
});

Then('parseSealedStepAdmission returns undefined for {string}', function (condition: string) {
  const { receipt } = approval();
  let candidate: unknown;
  switch (condition) {
    case 'a specimen receipt':
      candidate = { ...receipt, kind: 'specimen' };
      break;
    case 'a malformed receipt':
      candidate = { version: 1 };
      break;
    case 'a tampered approved_sha256':
      candidate = { ...receipt, approved_sha256: '0'.repeat(64) };
      break;
    case 'a prefixed target repository': {
      const payload = {
        ...receipt.payload,
        target: { ...receipt.payload.target, repository: ' owner/repo' },
      };
      candidate = { version: 1, approved_sha256: sha(JSON.stringify(payload)), payload };
      break;
    }
    case 'a suffixed target repository': {
      const payload = {
        ...receipt.payload,
        target: { ...receipt.payload.target, repository: 'owner/repo ' },
      };
      candidate = { version: 1, approved_sha256: sha(JSON.stringify(payload)), payload };
      break;
    }
    default:
      assert.fail(condition);
  }
  // Parsing a malformed receipt is a negative result, never an exception.
  assert.doesNotThrow(() => assert.equal(parseSealedStepAdmission(candidate), undefined));
});
