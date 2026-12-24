import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  basesOf,
  delivered,
  deliveryOf,
  openedKeys,
  replaysOf,
  specimensAt,
  type BranchReplays,
  type Delivery,
  type PlayedReplay,
} from '../../src/hosted-specimens.js';
import type { SpecimenSources } from '../../src/specimen-tool.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';
import {
  at,
  BRIEF,
  commitOf,
  decide,
  EVIDENCE,
  filesOfBranch,
  filesOfMain,
  headOf,
  playedReplay,
  PROOF,
  REGISTER,
  steeredBy,
  STRANGE,
  type Content,
  type Files,
} from './specimen-branch.js';
import { PIN } from './specimen-fixture.js';

interface Branch {
  readonly root: string;
  readonly files: Files;
  readonly sources: SpecimenSources;
}
const branchOf = (world: SandboxWorld) => stored<Branch>(world, 'specimenBranch');
const sourcesOf = (world: SandboxWorld, files: Files): SpecimenSources => {
  const root = commitOf(world, files);
  return specimensAt(root, headOf(root));
};
/** What `main` says, read from its commit too: the committed specimens, unless the scenario gives others. */
const main = (world: SandboxWorld): SpecimenSources =>
  sourcesOf(world, (world.state['specimenMain'] as Files | undefined) ?? filesOfMain());

function given(world: SandboxWorld, what: string): void {
  const files = filesOfBranch(what);
  const root = commitOf(world, files);
  world.state['specimenBranch'] = { root, files, sources: specimensAt(root, headOf(root)) } satisfies Branch;
}
Given('a branch that holds its specimens', function () {
  given(this, 'nothing changes');
});
Given(/^a branch where (.+)$/, function (what: string) {
  given(this, what);
});
const STEERS = '.claude/agents/own.md';
Given(
  'a text of the review of CI that is {string} on main and {string} on the branch',
  function (before: string, after: string) {
    const filesWith = (text: string) => {
      const files = filesOfMain();
      if (text !== 'absent') steeredBy({ [STEERS]: text.replaceAll('\\n', '\n') })(files);
      return files;
    };
    this.state['specimenMain'] = filesWith(before);
    this.state['specimenBranch'] = { sources: sourcesOf(this, filesWith(after)) };
  },
);
Then(/^the branch opens (nothing|front matter|shell commands) of this text$/, function (opened: string) {
  const { plays, refused } = owed(this);
  const opens = opened !== 'nothing';
  assert.deepEqual(
    refused.map((reason) => reason.split('; ').slice(1)),
    opens ? [[`repository/${STEERS}: ${opened}`]] : [],
  );
  // No replay was made of a text that steers a review for the first time.
  assert.equal(plays.length, opens ? 0 : 1);
});

When('every file of its checkout is written over', function () {
  const { root, files } = branchOf(this);
  for (const path of files.keys()) writeFileSync(join(root, path), 'written over\n');
});
Then('its specimens read as they were committed', function () {
  const { root, files } = branchOf(this);
  // Read after the change of the disk: the first reading was before it.
  const sources = specimensAt(root, headOf(root));
  assert.equal(sources.readSpecimens(), files.get(at('specimens/specimens.json')));
  assert.equal(sources.readResults(), files.get(REGISTER));
  assert.equal(sources.readEvidence(PROOF), files.get(EVIDENCE));
  assert.equal(sources.readInput('review-anchor/brief.md'), files.get(BRIEF));
  assert.equal(sources.readLauncher('review.json'), files.get(at('review.json')));
  assert.equal(sources.readLauncher('../../REVIEW.md'), files.get('REVIEW.md'));
  assert.equal(sources.claudeCodePin(), PIN());
});

When('its brief is read, and its repository is then gone', function () {
  const { root, sources } = branchOf(this);
  sources.readInput('review-anchor/brief.md');
  rmSync(join(root, '.git'), { recursive: true });
});
Then('its brief reads as it was committed', function () {
  const { sources, files } = branchOf(this);
  assert.equal(sources.readInput('review-anchor/brief.md'), files.get(BRIEF));
});

/** The files that steer a session from the text of `main`, one of them no text at all. */
Given('a branch whose review of CI takes a file that is no UTF-8 on main', function () {
  const steered = (content: Content) => {
    const files = filesOfMain();
    steeredBy({ [STEERS]: 'Read.\n' })(files);
    return files.set(STEERS, content);
  };
  this.state['specimenMain'] = steered(Buffer.from([0xff]));
  this.state['specimenBranch'] = { sources: sourcesOf(this, steered('Read.\n')) };
});
Then('main stops at that file, which no answer stands in for', function () {
  assert.throws(() => owed(this), { name: 'TypeError', code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
});

/** What a reading gives: `the text` that was committed, `nothing`, a named refusal, or `an error`. */
function readingOf(read: () => string | undefined, content: Content | undefined): string {
  try {
    const text = read();
    return text === undefined ? 'nothing' : text === content ? 'the text' : 'another text';
  } catch (error) {
    const { message } = error as Error;
    return message.startsWith('SPECIMEN_') ? message : 'an error';
  }
}
Then(/^reading its evidence and its brief gives (.+) and (.+)$/, function (evidence: string, brief: string) {
  const { files, sources } = branchOf(this);
  assert.equal(
    readingOf(() => sources.readEvidence(PROOF), files.get(EVIDENCE)),
    evidence,
  );
  assert.equal(
    readingOf(() => sources.readInput('review-anchor/brief.md'), files.get(BRIEF)),
    brief,
  );
});

Then(
  /^the key (.+) that is (.+) on main and (.+) on the branch opens (itself|nothing)$/,
  function (key: string, before: string, after: string, opened: string) {
    // The key alone in its file, `absent` for a file without it; what is around it is the same.
    const fileOf = (value: string): unknown =>
      value === 'absent'
        ? key
            .split(' > ')
            .slice(0, -1)
            .reduceRight<unknown>((inner, name) => ({ [name]: inner }), {})
        : key.split(' > ').reduceRight<unknown>((inner, name) => ({ [name]: inner }), JSON.parse(value));
    const keys = openedKeys(decide, fileOf(before), fileOf(after));
    assert.deepEqual(keys, opened === 'itself' ? [key] : []);
  },
);

/** Every commit of these branches is one of `main`, but the strange one. */
const mergedOf = (sources: SpecimenSources) => new Set(basesOf(sources).filter((base) => base !== STRANGE));
When('main reads what it owes', function () {
  const { sources } = branchOf(this);
  const own = main(this);
  this.state['owed'] = () => replaysOf(decide, own, sources, mergedOf(sources));
});
const owed = (world: SandboxWorld) => stored<() => BranchReplays>(world, 'owed')();

/** `no session`, or `<count> session(s) of <specimen> <model>`, one or more joined by ` + `. */
const assertPlays = ({ plays }: BranchReplays, expected: string) =>
  assert.deepEqual(
    plays.map(({ specimen, model, sessions }) =>
      [sessions, sessions === 1 ? 'session' : 'sessions', 'of', specimen, model].join(' '),
    ),
    expected === 'no session' ? [] : expected.split(' + '),
  );
const assertRefused = ({ refused }: BranchReplays, expected: string) =>
  assert.deepEqual(refused, expected === 'nothing' ? [] : expected.split(' + '));
Then(/^it gets (no session|\d+ sessions? of .+)$/, function (plays: string) {
  assertPlays(owed(this), plays);
});
Then(/^it is refused (nothing|\S+ claude-.+)$/, function (refused: string) {
  assertRefused(owed(this), refused);
});

const REVIEW = ['review-anchor', 'claude-opus-5-5'] as const;
const SCOUT = ['scout-anchor', 'claude-sonnet-5-5'] as const;
const left = (world: SandboxWorld) => stored<readonly PlayedReplay[]>(world, 'played');
const deliver = (world: SandboxWorld, sources = branchOf(world).sources) =>
  deliveryOf(decide, sources, left(world));

// Used as a step of any keyword: what the sessions left is a fact of the scenario or its event.
When('the sessions left a review that held, a scout that missed and a review that held', function () {
  this.state['played'] = [
    playedReplay(...REVIEW, 'rHeld01'),
    playedReplay(...SCOUT, 'rFresh1', true),
    playedReplay(...REVIEW, 'rHeld03'),
  ];
});
Then('the register gains these three lines, and their evidence beside it', function () {
  const { sources } = branchOf(this);
  const lines = left(this);
  assert.deepEqual(deliver(this), {
    register: sources.readResults() + lines.map(({ line }) => `${line}\n`).join(''),
    evidence: {
      'rHeld01.review-anchor.claude-opus-5-5.json': lines[0]!.evidence,
      'rFresh1.scout-anchor.claude-sonnet-5-5.json': lines[1]!.evidence,
      'rHeld03.review-anchor.claude-opus-5-5.json': lines[2]!.evidence,
    },
  } satisfies Delivery);
});
Then(
  /^once they are delivered the branch owes (\d+ sessions? of \S+ \S+), and is refused (.+)$/,
  function (plays: string, refused: string) {
    // The evidence the branch had is still read beside the one it gains.
    const after = replaysOf(
      decide,
      main(this),
      delivered(branchOf(this).sources, deliver(this)),
      mergedOf(branchOf(this).sources),
    );
    assertPlays(after, plays);
    assertRefused(after, refused);
  },
);
When('what they left was delivered already', function () {
  const { sources } = branchOf(this);
  this.state['deliveredAlready'] = delivered(sources, deliver(this));
});
Then('the register gains no line', function () {
  const sources = stored<SpecimenSources>(this, 'deliveredAlready');
  assert.deepEqual(deliver(this, sources), { register: sources.readResults(), evidence: {} });
});

const MISSED = 'says that it held where its evidence says that it missed';
const LINES: Record<string, (record: Record<string, any>) => string> = {
  'names a cost its evidence does not': (record) => JSON.stringify({ ...record, costUsd: 0.25 }),
  'is of a prompt that the branch has left': (record) =>
    JSON.stringify({ ...record, binding: { ...record['binding'], prompt_sha256: '0'.repeat(64) } }),
  'is no line of the register': () => '{"specimen":',
  'is of a specimen that is not there': (record) => JSON.stringify({ ...record, specimen: 'no-such' }),
  'says that a session is owed': ({ specimen, model, binding }) =>
    JSON.stringify({ specimen, model, binding, state: 'owed' }),
  [MISSED]: (record) =>
    JSON.stringify({ ...record, observed: JSON.parse(playedReplay(...SCOUT, 'rHeld01').line).observed }),
};
When(/^the sessions left a replay whose line (.+)$/, function (what: string) {
  const { line, evidence } =
    what === MISSED ? playedReplay(...SCOUT, 'rHeld01', true) : playedReplay(...REVIEW, 'rHeld01');
  const change = LINES[what];
  assert.ok(change !== undefined, `no line that "${what}"`);
  this.state['played'] = [{ line: change(JSON.parse(line)), evidence }];
});
Then(/^the delivery stops at that line, for (SPECIMENS?_.+)$/, function (reason: string) {
  assert.throws(() => deliver(this), { message: `SPECIMEN_LINE_REFUSED ${reason}: ${left(this)[0]!.line}` });
});
