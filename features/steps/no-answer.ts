import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import { answersOf } from './model-answer.js';
import { decide } from '../../tools/workflow-programs/features/steps/fixtures.js';
import {
  BROKE,
  FOR_NOW,
  type Given as Answer,
  SILENCE,
  isSilent,
} from '../../tools/workflow-programs/src/domain/answer.js';
import * as shared from '../../packages/contracts/src/github-answer.js';

/**
 * What a program says when GitHub gives it no answer, and what its job, started again, does not do twice
 * (docs/design/journal/445.md). The words are those of .github/claude/silence.py, asked here as the programs ask them.
 */
const SCRIPT = [
  'import json, runpy, sys',
  `silence = runpy.run_path(${JSON.stringify(join(ROOT, '.github/claude/silence.py'))})`,
  'print(json.dumps(eval(sys.argv[1], {**silence, "texts": json.loads(sys.argv[2])})))',
].join('\n');
function asked(expression: string, texts: unknown = null): unknown {
  const ran = spawnSync('python3', ['-I', '-B', '-c', SCRIPT, expression, JSON.stringify(texts)], {
    encoding: 'utf8',
  });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout) as unknown;
}
/** The texts of a table of one column. */
const textsOf = (table: DataTable): string[] => table.raw().map(([text = '']) => text);

Then(
  /^gh had (an|no) answer about what it asked for when it writes:$/,
  function (which: string, table: DataTable) {
    const texts = textsOf(table);
    assert.ok(texts.length > 0);
    assert.deepEqual(
      asked('[silent(text) for text in texts]', texts),
      texts.map(() => which === 'no'),
    );
  },
);
Then(/^(a|no) service answered a tool that writes:$/, function (which: string, table: DataTable) {
  const texts = textsOf(table);
  assert.ok(texts.length > 0);
  assert.deepEqual(
    asked('[no_service(text) for text in texts]', texts),
    texts.map(() => which === 'no'),
  );
});
Then(
  'an answer past a limit, as its header says, is a silence whatever its message, and a refusal without it',
  function () {
    const facts = '[is_silent(403, "", limited=limited) for limited in (True, False)]';
    assert.deepEqual(asked(facts), [true, false]);
  },
);
/** How a call of a program that writes this on its error output and exits so ends, for the program that made it. */
const CALL = `
import runpy, sys
silence = runpy.run_path(sys.argv[1])
command, limit = ["sh", "-c", sys.argv[2]], float(sys.argv[3])
try:
    print("answer", silence["answer_of"](command, timeout=limit))
except silence["Unanswered"] as stopped:
    print("silence", stopped, stopped.code, stopped.silent)
except Exception as stopped:
    print("refusal", type(stopped).__name__)
`;
Then('a program that asks GitHub and {} takes it for {}', function (what: string, taken: string) {
  const calls: Record<string, [shell: string, limit: string]> = {
    'is answered': ['echo it', '60'],
    'is told HTTP 502 as gh exits 4': ["printf '\\377 HTTP 502' >&2; exit 4", '60'],
    'is told HTTP 404 as gh exits 4': ["printf '\\377 HTTP 404' >&2; exit 4", '60'],
    'hears nothing until its limit': ['exec sleep 60', '0.2'],
  };
  const call = calls[what];
  assert.ok(call !== undefined, `no call that ${what}`);
  const operands = ['-I', '-B', '-c', CALL, join(ROOT, '.github/claude/silence.py'), ...call];
  const ran = spawnSync('python3', operands, { encoding: 'utf8' });
  assert.deepEqual([ran.stderr, ran.stdout], ['', `${taken}\n`]);
});
Then(
  'a script that asks through silence.py and {} ends with {int}, reads {string} and says {string}',
  function (what: string, code: number, read: string, says: string) {
    const shells: Record<string, string> = {
      'is answered': "printf 'one\\377\\n'; echo aside >&2",
      'is told HTTP 502 as gh exits 4': "echo half; printf '::error::a\\n\\377 HTTP 502\\n' >&2; exit 4",
      'is told HTTP 404 as gh exits 1': 'echo half; echo HTTP 404 >&2; exit 1',
    };
    const operands = ['-I', '-B', join(ROOT, '.github/claude/silence.py'), 'sh', '-c', shells[what]!];
    const ran = spawnSync('python3', operands, { encoding: 'latin1' });
    const written = Buffer.from(ran.stderr, 'latin1').toString('utf8');
    assert.deepEqual(
      [ran.status, ran.stdout, written.split('\n').filter(Boolean).join(' | ')],
      [code, read === '' ? '' : `${read}\u00ff\n`, says],
    );
  },
);
Then('a message without a status, of which nothing is known, is a silence', function () {
  assert.deepEqual(asked('[is_silent(None, "x"), is_silent(None, "x", said=True)]'), [true, false]);
});
Then('the merge chain reads the same words and the same statuses as the other programs', function () {
  assert.deepEqual(asked('[FOR_NOW.pattern, FOR_NOW.flags & 2, BROKE]'), [FOR_NOW.source, 2, BROKE]);
  assert.deepEqual([FOR_NOW.flags, shared.FOR_NOW], ['i', FOR_NOW]);
  const messages = [
    'Not Found',
    'Base branch was modified. Review and try the merge again.',
    `${BROKE} on 7.`,
  ];
  const answers: Answer[] = [undefined, 399, 400, 403, 408, 429, 499, 500].flatMap((status) =>
    messages.flatMap((message) =>
      [false, true].map((limited) => ({ ...(status === undefined ? {} : { status }), message, limited })),
    ),
  );
  const ofPython = asked(
    '[is_silent(one.get("status"), one["message"], said=True, limited=one["limited"]) for one in texts]',
    answers,
  );
  assert.deepEqual(
    answers.map((answer) => isSilent(answer, decide)),
    ofPython,
  );
  assert.deepEqual(
    answers.map(({ status, message, limited = false }) =>
      status === undefined ? null : shared.isSilent(decide, { status, message, limited }),
    ),
    (ofPython as boolean[]).map((silent, rank) => (answers[rank]!.status === undefined ? null : silent)),
  );
});
Then('the line that starts a job again is the one that the retry reads', function () {
  assert.deepEqual([asked('SILENCE'), shared.SILENCE], [SILENCE, SILENCE]);
  const retry = join(ROOT, 'scripts/ci_job_end.py');
  const read = `__import__("runpy").run_path(${JSON.stringify(retry)})["UNREACHED"]`;
  const pairs = asked(read) as [string, string][];
  assert.ok(pairs.some(([title, word]) => `::notice title=${title}::${word}` === SILENCE));
});

// The comments of a job that starts again.

/** Twenty blockers of 4,000 characters, the longest answer review.schema.json takes. */
const blockers = (said: string): object[] =>
  Array.from({ length: Math.min(20, Math.ceil(said.length / 4000)) }, (_, rank) => ({
    file: 'src/a.ts',
    line: rank + 1,
    title: 'A defect',
    description: said.slice(rank * 4000, (rank + 1) * 4000).trim(),
  }));
const PUBLISHERS: Record<string, { file: string; answer: (said: string) => object; verdict: string }> = {
  'the security review': {
    file: '.github/claude-security-review/publish.py',
    answer: (said) => ({
      findings: [
        {
          file: 'src/a.ts',
          line: 1,
          severity: 'HIGH',
          category: 'injection',
          description: said,
          exploit_scenario: 'One.',
          recommendation: 'Two.',
          confidence: 0.9,
        },
      ],
    }),
    verdict: '',
  },
  'the review': {
    file: '.github/claude-review/publish.py',
    answer: (said) => ({ verdict: 'block', summary: 'Read.', blockers: blockers(said), notes: [] }),
    verdict: 'verdict=block\n',
  },
};
/** A text whose words are numbers, so that no part of it is taken for another. */
const LONG = Array.from({ length: 22_000 }, (_, rank) => String(rank).padStart(6, '0')).join(' ');
const MARK = '<!-- run 42 -->';
type Comment = [login: string, body: string];
interface Kept {
  there: Comment[];
  posts: number;
  listed: number;
  lost: number;
  done: boolean;
  says: string;
}
interface Posting {
  folder: string;
  publisher: string;
  /** What was there before the run. */
  before: Comment[];
  ran: { status: number | null; stdout: string; summary: string; verdict: string };
}
const postingOf = (world: ArchitectWorld): Posting => stored<Posting>(world, 'posting');
const keptBy = ({ folder }: Posting): Kept =>
  JSON.parse(readFileSync(join(folder, 'bin/comments.json'), 'utf8')) as Kept;
function keep(posting: Posting, change: Partial<Kept>): void {
  writeFileSync(join(posting.folder, 'bin/comments.json'), JSON.stringify({ ...keptBy(posting), ...change }));
}
const oursOf = (posting: Posting): Comment[] => keptBy(posting).there.slice(posting.before.length);

function postingFor(world: ArchitectWorld, publisher: string, before: Comment[] = []): Posting {
  const folder = mkdtempSync(join(tmpdir(), 'aos-no-answer-'));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'bin'));
  cpSync(join(ROOT, 'features/fixtures/comments-gh.py'), join(folder, 'bin/gh'));
  chmodSync(join(folder, 'bin/gh'), 0o755);
  const kept: Kept = { there: before, posts: 0, listed: 0, lost: 0, done: false, says: '' };
  writeFileSync(join(folder, 'bin/comments.json'), JSON.stringify(kept));
  const ran = { status: null, stdout: '', summary: '', verdict: '' };
  return { folder, publisher, before, ran };
}
function attempt(world: ArchitectWorld, posting: Posting, number: number, said = LONG): void {
  const { file, answer } = PUBLISHERS[posting.publisher]!;
  const [output, summary] = ['output', 'summary'].map((name) => join(posting.folder, name)) as [
    string,
    string,
  ];
  for (const place of [output, summary]) writeFileSync(place, '');
  const { status, stdout, stderr } = spawnSync('python3', ['-I', join(ROOT, file), 'post'], {
    encoding: 'utf8',
    env: {
      PATH: `${join(posting.folder, 'bin')}${delimiter}${process.env['PATH'] ?? ''}`,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_RUN_ID: '42',
      GITHUB_RUN_ATTEMPT: String(number),
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      RUN_URL: 'https://github.com/o/r/actions/runs/42',
      GH_TOKEN: 'a-token-of-nobody',
      PR: '7',
      HEAD_SHA: 'a'.repeat(40),
      INPUT_COMPLETE: 'true',
      INPUT_CUT: '',
      ...answersOf(world, JSON.stringify(answer(said))),
    },
  });
  assert.equal(stderr, '');
  const [told, verdict] = [summary, output].map((place) => readFileSync(place, 'utf8')) as [string, string];
  posting.ran = { status, stdout, summary: told, verdict };
}
/** The comments of a run that lost no answer. */
function whole(world: ArchitectWorld, publisher: string, said = LONG): Comment[] {
  const posting = postingFor(world, publisher);
  attempt(world, posting, 1, said);
  assert.equal(posting.ran.status, 0);
  return oursOf(posting);
}

Given(
  /^a pull request where (.+) posts (\d) comments, and gets no answer about the (first|second|last), which GitHub (did all the same|did not do)$/,
  function (publisher: string, count: string, rank: string, did: string) {
    const ours = whole(this, publisher);
    assert.equal(ours.length, Number(count));
    const lost = rank === 'last' ? ours.length : ['first', 'second'].indexOf(rank) + 1;
    // A run before posted the same text, but for its number; a comment of the bot holds separators that JSON leaves as
    // they are; and another account copied, before and after, what this run is to say, its mark too.
    const others: Comment[] = ours.map(([login, body]) => [login, body.replaceAll('42', '41')]);
    const copies: Comment[] = ours.map(([, body]) => ['someone', body]);
    const odd: Comment = ['github-actions[bot]', 'one\u2028two\u0085three'];
    const thanks = Array.from({ length: 100 }, (): Comment => ['someone', 'Thanks.']);
    const posting = postingFor(this, publisher, [...others, odd, ...thanks, ...copies]);
    this.state['posting'] = posting;
    keep(posting, { lost, done: did === 'did all the same' });
    attempt(this, posting, 1);
  },
);
Then('its job ends without a verdict and starts again', function () {
  const { ran } = postingOf(this);
  assert.deepEqual([ran.status, ran.stdout, ran.verdict], [3, `${SILENCE}\n`, '']);
  assert.match(ran.summary, /could not be posted \(gh exited 1\)\.\n$/);
});
/** What another run of the bot said since. */
const SINCE = 'What another run says.';
When('it is started again', function () {
  const posting = postingOf(this);
  const later: Comment[] = [
    ['someone', `Later. ${MARK}`],
    ['github-actions[bot]', SINCE],
  ];
  keep(posting, { there: [...keptBy(posting).there, ...later] });
  attempt(this, posting, 2);
});
Then(
  'the comments of the run are those of a run that lost no answer, and a third attempt posts nothing',
  function () {
    const posting = postingOf(this);
    const said = (): Comment[] =>
      oursOf(posting).filter(([login, body]) => login !== 'someone' && body !== SINCE);
    assert.equal(posting.ran.status, 0);
    assert.equal(posting.ran.stdout, '');
    const wanted = whole(this, posting.publisher);
    assert.deepEqual(said(), wanted);
    attempt(this, posting, 3);
    const { status, verdict } = posting.ran;
    assert.deepEqual([status, verdict], [0, PUBLISHERS[posting.publisher]!.verdict]);
    assert.deepEqual(said(), wanted);
  },
);
Then('the first attempt of a run lists no comment', function () {
  const posting = postingFor(this, 'the review');
  attempt(this, posting, 1);
  assert.equal(keptBy(posting).listed, 0);
});
Then(
  'a later attempt that says something else says the whole of it, after what the first one said',
  function () {
    const posting = postingFor(this, 'the review');
    const [first, other] = ['One thing.', 'Another thing.'].map((said) => whole(this, 'the review', said));
    attempt(this, posting, 1, 'One thing.');
    attempt(this, posting, 2, 'Another thing.');
    attempt(this, posting, 3, 'One thing.');
    assert.deepEqual(oursOf(posting), [...first!, ...other!, ...first!]);
  },
);
Then(
  /^the job of (the review|the security review) ends without a verdict when gh writes "(.+)", and (starts again|nothing starts it again)$/,
  function (publisher: string, says: string, then: string) {
    for (const number of [1, 2]) {
      const posting = postingFor(this, publisher);
      keep(posting, { says });
      attempt(this, posting, number);
      const { status, stdout, verdict } = posting.ran;
      assert.deepEqual([status, stdout, verdict], [3, then === 'starts again' ? `${SILENCE}\n` : '', '']);
    }
  },
);

// The owner mention of claude.yml (features/fixtures/bot-again.py).

const replayed = (...how: string[]): void => {
  const ran = spawnSync('python3', ['-IB', join(ROOT, 'features/fixtures/bot-again.py'), ...how], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'], TMPDIR: process.env['TMPDIR'] },
  });
  assert.equal(ran.stdout.trim(), 'as expected', ran.stderr);
  assert.equal(ran.status, 0);
};
Then(
  /^the bot, asked on (?:a|an) (pull request|issue), leaves the same when it gets no answer about (the branch|the commit|a comment|the last comment), which GitHub (did all the same|did not do)$/,
  function (where: string, what: string, did: string) {
    replayed(where, 'loses', what, did === 'did all the same' ? 'done' : 'not done');
  },
);
Then(
  /^the bot, asked on (?:a|an) (pull request|issue), ends (?:what it began|there) when main (.+)$/,
  function (where: string, what: string) {
    replayed(where, 'main', what);
  },
);
Then(
  /^the bot, asked on (?:a|an) (pull request|issue) and started again, writes nothing when it finds there (.+)$/,
  function (where: string, what: string) {
    replayed(where, 'meets', what);
  },
);
Then(
  /^the bot takes "(.+)", said about its commit, for a (silence|refusal)$/,
  function (message: string, kind: string) {
    for (const where of ['pull request', 'issue']) replayed(where, 'is told', message, kind);
  },
);
