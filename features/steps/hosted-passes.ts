// The job `loop / build` of features/repository/hosted-passes.feature: what it plays, says and leaves.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';
import { hosted, JOB, play, STEP, TARGET, uploaded, type HostedBuild } from './hosted-passes-run.js';

Given('a hosted Build of the approved Plan', function () {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-passes-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const origin = join(lab, 'origin');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), text);
  };
  write('src/kept.ts', 'export const kept = 1;\n');
  write('package.json', JSON.stringify({ private: true, scripts: { test: 'node check.mjs' } }) + '\n');
  write(
    'check.mjs',
    "import { readFileSync } from 'node:fs';\n" +
      "const change = readFileSync('src/change.ts', 'utf8');\n" +
      "if (change.includes('key')) console.log(['sk', 'ant', 'api03', 'a'.repeat(40)].join('-'));\n" +
      "if (change.includes('broken')) throw Error('the change is broken');\n",
  );
  const errorBase = { version: 1, reflected: [], provenance: [], entries: [] };
  write('reflection/errors.json', JSON.stringify(errorBase, null, 2) + '\n');
  write(TARGET, readFileSync(join(ROOT, TARGET), 'utf8'));
  gitInFixture(origin, ['init', '-q', '-b', 'main']);
  commitAllInFixture(origin, 'Trusted destination');
  const head = () => gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
  const destination = head();
  gitInFixture(origin, ['checkout', '-q', '-b', 'step/' + STEP]);
  write('plan.md', '# Plan\n');
  commitAllInFixture(origin, 'Reviewed Plan');
  const start = head();
  gitInFixture(origin, ['checkout', '-q', 'main']);
  this.state['hosted build'] = { lab, destination, start } satisfies HostedBuild;
});

When('its job plays {string}', JOB, function (plays: string) {
  const build = hosted(this);
  build.ended = play(build, 'build', plays.split(', '));
});

Then(
  'the job ends with {string} after the sessions {string}',
  function (this: ArchitectWorld, end: string, sessions: string) {
    const { ended } = hosted(this);
    assert.deepEqual(
      [ended?.refusal ?? String(ended?.status), ended?.started.join(', ')],
      [end, sessions],
      JSON.stringify(ended),
    );
    assert.deepEqual(ended?.commands, ['npm ci --ignore-scripts', 'npm run typecheck']);
  },
);

interface Said {
  readonly build_pass?: string;
  readonly outcome: string;
  readonly failed_checks: string[];
  readonly stopped_short: string[];
  readonly reviews: {
    readonly name: string;
    readonly verdict: string;
    readonly findings?: Record<string, number>;
    readonly criteria?: { id: string; status: string }[];
    readonly claims?: { id: string; status: string }[];
  }[];
  readonly step_refusal?: string;
  readonly session_not_served?: { readonly session: string; readonly incident: string };
  readonly evidence?: unknown;
}

/** One line of the public log in the words of a scenario; a key no scenario names fails. */
function inWords(line: string): string | undefined {
  const {
    build_pass,
    outcome,
    failed_checks = [],
    stopped_short = [],
    reviews = [],
    step_refusal,
    session_not_served,
    evidence,
    ...others
  } = JSON.parse(line) as Said;
  assert.deepEqual(others, {});
  if (evidence !== undefined) return undefined;
  if (step_refusal !== undefined) return step_refusal;
  if (session_not_served !== undefined)
    return `${session_not_served.session} not served: ${session_not_served.incident}`;
  const statuses = (list: { id: string; status: string }[] = []) =>
    list.map(({ id, status }) => `${id} ${status}`);
  const reasons = [
    ...failed_checks.map((name) => name + ' failed'),
    ...stopped_short.map((name) => name + ' stopped short'),
    ...reviews.map(({ name, verdict, findings, criteria, claims }) => {
      if (findings)
        assert.deepEqual(Object.keys(findings), ['correctness', 'rule', 'contradiction', 'proposal']);
      return [
        name,
        verdict,
        ...Object.values(findings ?? {}),
        ...statuses(criteria),
        ...statuses(claims),
      ].join(' ');
    }),
  ];
  return `${build_pass} ${outcome}: ${reasons.join(', ')}`;
}

Then('its log holds {string}', function (lines: string) {
  const { ended } = hosted(this);
  assert.equal(ended?.said.map(inWords).filter(Boolean).join('; '), lines);
  // Nothing a model or a command wrote, whatever the shape of the line.
  for (const text of [
    'Not what the Plan asks',
    'Read in the file',
    'One other file',
    'is broken',
    'change.ts',
  ])
    assert.ok(!JSON.stringify(ended?.said).includes(text), text);
});

const evidenceOf = (build: HostedBuild) =>
  build.ended?.said.map((line) => (JSON.parse(line) as Said).evidence).filter((said) => said !== undefined);

Then('the job leaves no evidence', function () {
  assert.ok(!existsSync(uploaded(hosted(this), 'refused-build')));
  assert.deepEqual(evidenceOf(hosted(this)), []);
});

Then('the evidence is {string}', function (kept: string) {
  assert.ok(!existsSync(uploaded(hosted(this), 'refused-build')));
  assert.deepEqual(evidenceOf(hosted(this)), [kept]);
});

Then('no candidate leaves the job', function () {
  assert.ok(!existsSync(uploaded(hosted(this), 'output')));
});

Then('the candidate holds only {string}', function (name: string) {
  assert.deepEqual(readdirSync(uploaded(hosted(this), 'candidate')), [name]);
});

/** Every file under a folder, by its path from it. */
function filesUnder(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesUnder(join(folder, entry.name), prefix + entry.name + '/')
        : [prefix + entry.name],
    )
    .sort();
}

Then(
  'the job leaves as evidence of {string} the passes {string}',
  function (this: ArchitectWorld, reason: string, passes: string) {
    const build = hosted(this);
    const evidence = uploaded(build, 'refused-build');
    // A person takes the commits of the bundle on top of the public one, and reads why each pass was refused.
    const reader = join(build.lab, 'reader');
    gitInFixture(build.lab, ['clone', '-q', '--no-local', join(build.lab, 'origin'), reader]);
    gitInFixture(reader, ['fetch', '-q', join(evidence, 'work.bundle'), 'step/' + STEP]);
    const kept = passes.split(', ').flatMap((name) => {
      const record = JSON.parse(gitInFixture(reader, ['show', `FETCH_HEAD:steps/${name}/record.json`])) as {
        outcome: string;
        kept: { run: string; files: Record<string, string> };
      };
      assert.equal(record.outcome, 'refused');
      return [...Object.keys(record.kept.files), 'pass.commit.json'].map(
        (file) => `steps/${record.kept.run}/${name}/${file}`,
      );
    });
    const files = ['refusal.json', 'work.bundle', ...kept].sort();
    assert.deepEqual(filesUnder(evidence), files);
    assert.deepEqual(
      evidenceOf(build)?.map((said) => (said as string[]).toSorted()),
      [files],
    );
    const summary = JSON.parse(readFileSync(join(evidence, 'refusal.json'), 'utf8')) as {
      passes: unknown[];
    };
    const said = build.ended!.said.map((line) => JSON.parse(line) as Said);
    assert.deepEqual(summary, {
      step: STEP,
      start: build.start,
      reason,
      passes: said.filter(({ build_pass }) => build_pass !== undefined),
    });
    assert.equal(summary.passes.length, passes.split(', ').length);
  },
);
