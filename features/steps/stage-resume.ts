import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

interface Resume {
  takeUp(
    env: Record<string, string | undefined>,
    paid: { job: string; step: string },
    folder: string,
    transport: typeof fetch,
  ): Promise<{ mode: 'start' } | { mode: 'resume'; session: string }>;
  keepPaused(paused: { attempt: number; session: string }, directory: string, output: string): void;
  restorePaused(folder: string, directory: string): void;
}
const { takeUp, keepPaused, restorePaused } = (await import(
  pathToFileURL(join(ROOT, 'scripts/stage-resume.mjs')).href
)) as Resume;

const PAID = { job: 'loop / generate', step: 'Generate' };

interface Stage {
  reserved: string;
  ends: string[];
  folder: string;
  read: number[];
  answer: string;
}
const stageOf = (world: ArchitectWorld) => stored<Stage>(world, 'stage');
const folder = () => mkdtempSync(join(tmpdir(), 'aos-stage-'));

Given(
  /^a stage reserved by the attempt (\S+), whose paid step ended as "(.*)" in the attempts from the first$/,
  function (reserved: string, ends: string) {
    this.state['stage'] = {
      reserved,
      ends: ends.split(' ').flatMap((part) => {
        const [end, times = '1'] = part.split('*');
        return Array<string>(Number(times)).fill(end!);
      }),
      folder: folder(),
      read: [],
      answer: '',
    } satisfies Stage;
  },
);
Given('the session kept is the one of the attempt {string}', function (kept: string) {
  const { folder: at } = stageOf(this);
  if (kept === 'none') return;
  const paused = JSON.stringify({ attempt: Number(kept), session: `session-${kept}` });
  writeFileSync(join(at, 'paused.json'), kept === 'cut' ? '{"attempt":1' : paused);
});

const ended = (attempt: number): string => `2026-12-23T00:${String(attempt).padStart(2, '0')}:00Z`;

/**
 * Every job of the run, as GitHub lists them. An attempt that did not run the paid job again lists a copy of it, with its
 * own number and the end of the original.
 */
function jobsOf(ends: string[]) {
  let original = 0;
  return ends.flatMap((end, index) => {
    const attempt = index + 1;
    if (end !== 'copied') original = attempt;
    const played = ends[original - 1]!;
    const before = { name: 'Checkout', conclusion: 'success' };
    const steps = played === 'absent' ? undefined : [before, { name: PAID.step, conclusion: played }];
    return [
      {
        name: 'loop / decide',
        run_attempt: attempt,
        completed_at: ended(0),
        steps: [{ name: PAID.step, conclusion: 'success' }],
      },
      {
        name: PAID.job,
        run_attempt: attempt,
        completed_at: ended(original),
        ...(steps && { steps }),
      },
    ];
  });
}
When(
  'the attempt {int} takes it up, started by {string}',
  async function (this: ArchitectWorld, attempt: number, actor: string) {
    const stage = stageOf(this);
    const env = {
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_RUN_ID: '900',
      GITHUB_TOKEN: 'fixture-only',
      GITHUB_RUN_ATTEMPT: String(attempt),
      GITHUB_TRIGGERING_ACTOR: actor,
      STAGE_ATTEMPT: stage.reserved === 'none' ? undefined : stage.reserved,
    };
    const transport = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const [, asked] =
        /^https:\/\/api\.github\.com\/repos\/o\/r\/actions\/runs\/900\/jobs\?filter=all&per_page=100&page=(\d+)$/.exec(
          String(url),
        )!;
      assert.deepEqual(init, {
        redirect: 'error',
        headers: { accept: 'application/vnd.github+json', authorization: 'Bearer fixture-only' },
      });
      const page = Number(asked);
      stage.read.push(page);
      if (stage.ends[page - 1] === 'unread') return new Response(null, { status: 503 });
      // The last attempt first: the order of the pages is not one the reader may rest on.
      const jobs = jobsOf(stage.ends).reverse();
      const next = page * 100 < jobs.length;
      const link = `<https://api.github.com/a>; rel="${next ? 'next' : 'first'}"`;
      return Response.json(
        { total_count: jobs.length, jobs: jobs.slice((page - 1) * 100, page * 100) },
        jobs.length > 100 ? { headers: { link } } : undefined,
      );
    };
    stage.answer = await takeUp(env, PAID, stage.folder, transport).then(
      (taken) => (taken.mode === 'resume' ? `resume ${taken.session}` : taken.mode),
      (error: Error) => error.message,
    );
  },
);
Then('it answers {string} after reading the pages {string}', function (answer: string, read: string) {
  const stage = stageOf(this);
  assert.deepEqual([stage.answer, stage.read.join(' ')], [answer, read]);
});

interface Session {
  directory: string;
  files: Record<string, string>;
  output: string;
  restored: string;
  refused?: string | undefined;
}
const sessionOf = (world: ArchitectWorld) => stored<Session>(world, 'session');
const read = (directory: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.slice(directory.length + 1), readFileSync(path, 'latin1')] as [string, string])
      .sort(([one], [other]) => (one < other ? -1 : 1)),
  );

Given('a session of {int} files in folders, the first of which is hidden', function (count: number) {
  const directory = folder();
  for (let index = 0; index < count; index++) {
    const path = join(directory, index === 0 ? '.host.json' : `prd-output/${index % 10}/${index}.md`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from([index % 256, 0, 255]));
  }
  const output = join(folder(), 'pause');
  this.state['session'] = {
    directory,
    files: read(directory),
    output,
    restored: folder(),
  } satisfies Session;
});
When('it is kept and read on another runner', function () {
  const { directory, output, restored } = sessionOf(this);
  keepPaused({ attempt: 4, session: 'define-a' }, directory, output);
  restorePaused(output, restored);
});
Then('the files are the same, byte for byte, and only their owner may read them', function () {
  const { files, output, restored } = sessionOf(this);
  assert.deepEqual(read(restored), files);
  assert.equal(readFileSync(join(output, 'paused.json'), 'utf8'), '{"attempt":4,"session":"define-a"}\n');
  for (const at of [output, restored])
    for (const path of Object.keys(read(at)))
      assert.equal(statSync(join(at, path)).mode & 0o777, 0o600, path);
});
Given(/^it holds (a credential shape|a link)$/, function (what: string) {
  const { directory } = sessionOf(this);
  const key = ['sk', 'ant', 'api03', 'A'.repeat(40)].join('-');
  if (what === 'a link') symlinkSync('/etc/hostname', join(directory, 'prd-output', 'link'));
  else writeFileSync(join(directory, 'prd-output', 'text'), `The key is ${key}.`);
});
Then('it is not kept, by {string}, and no folder is left', function (code: string) {
  const { directory, output } = sessionOf(this);
  assert.throws(() => keepPaused({ attempt: 1, session: 'define-a' }, directory, output), { message: code });
  assert.equal(existsSync(output), false);
});
When('it is kept and read where a session already is', function () {
  const session = sessionOf(this);
  keepPaused({ attempt: 1, session: 'define-a' }, session.directory, session.output);
  writeFileSync(join(session.restored, '.host.json'), 'another');
  try {
    restorePaused(session.output, session.restored);
  } catch (error) {
    session.refused = (error as NodeJS.ErrnoException).code;
  }
});
Then('it is refused, and the session that was there is as it was', function () {
  const { refused, restored } = sessionOf(this);
  assert.equal(refused, 'EEXIST');
  assert.equal(readFileSync(join(restored, '.host.json'), 'utf8'), 'another');
});
