// The job `loop / build` of features/repository/hosted-passes.feature: what it plays, says and leaves.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
import { CHANGE_PROJECT } from '../../packages/sandbox/features/change-project.js';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';
import { changePlan, OWN, STEP, TARGET } from './hosted-passes-plan.js';
import { hosted, JOB, play, uploaded, type HostedBuild } from './hosted-passes-run.js';

/** The files of the launcher that its admission reads by their path in the checkout of the job. */
const LAUNCHER = [TARGET, 'tools/plan/intent-form.json'];

/** Commits files on the branch the repository is on, and answers the commit. */
function commitOf(
  origin: string,
  files: Readonly<Record<string, string | Uint8Array>>,
  subject: string,
): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), text, { mode: path === 'aos' ? 0o755 : 0o644 });
  }
  commitAllInFixture(origin, subject);
  return gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
}

/** The run starts from a commit of main; the three approved documents are as many commits on the branch of the Step. */
async function startOf(lab: string, files: Readonly<Record<string, string>>): Promise<HostedBuild> {
  const origin = join(lab, 'origin');
  const destination = commitOf(origin, files, 'Trusted destination');
  const { accepted, stages } = await changePlan(OWN);
  gitInFixture(origin, ['checkout', '-q', '-B', 'step/' + STEP]);
  const [, , start = ''] = stages.map((stage, index) =>
    commitOf(origin, stage, `Approved document ${index + 1}`),
  );
  gitInFixture(origin, ['checkout', '-q', 'main']);
  return { lab, target: OWN, destination, start, accepted };
}

Given('a hosted Build of the approved Plan', async function () {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-passes-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const origin = join(lab, 'origin');
  mkdirSync(origin);
  gitInFixture(origin, ['init', '-q', '-b', 'main']);
  const errorBase = { version: 1, reflected: [], provenance: [], entries: [] };
  this.state['hosted build'] = await startOf(lab, {
    'src/kept.ts': 'export const kept = 1;\n',
    ...CHANGE_PROJECT,
    'features/kept.feature':
      'Feature: kept\n' +
      '  Scenario: it passes\n    Then the answer is 41\n' +
      '  Scenario: it always failed\n    Then the answer is 40\n',
    'reflection/errors.json': JSON.stringify(errorBase, null, 2) + '\n',
    // What the launcher of the run reads in its own checkout.
    ...Object.fromEntries(LAUNCHER.map((path) => [path, readFileSync(join(ROOT, path), 'utf8')])),
  });
});

Given('main already holds the Step {string}', async function (name: string) {
  const other = { [`steps/${name}/brief.md`]: '# Another Step\n' };
  this.state['hosted build'] = await startOf(hosted(this).lab, other);
});

When('its job plays {string}', JOB, function (plays: string) {
  const build = hosted(this);
  build.ended = play(build, 'build', plays.split(', '));
});

Then(
  'the job ends with {string} after the sessions {string}',
  function (this: ArchitectWorld, end: string, sessions: string) {
    const { ended, placed } = hosted(this);
    assert.deepEqual(
      [ended?.refusal ?? String(ended?.status), ended?.started.join(', ')],
      [end, sessions],
      JSON.stringify(ended),
    );
    // The project of a target was installed by another job, which has no secret.
    assert.deepEqual(ended?.commands, placed ? [] : ['npm ci --ignore-scripts', 'npm run typecheck']);
  },
);

interface Said {
  readonly build_pass?: string;
  readonly outcome: string;
  readonly failed_checks: string[];
  readonly not_established_checks: string[];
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
  readonly check_not_established?: string;
  readonly meaning?: string;
  readonly evidence?: unknown;
}

/** One line of the public log in the words of a scenario; a key no scenario names fails. */
function inWords(line: string): string | undefined {
  const {
    build_pass,
    outcome,
    failed_checks = [],
    not_established_checks = [],
    stopped_short = [],
    reviews = [],
    step_refusal,
    session_not_served,
    check_not_established,
    meaning,
    evidence,
    ...others
  } = JSON.parse(line) as Said;
  assert.deepEqual(others, {});
  if (evidence !== undefined) return undefined;
  if (step_refusal !== undefined) return step_refusal;
  if (session_not_served !== undefined)
    return `${session_not_served.session} not served: ${session_not_served.incident}`;
  if (check_not_established !== undefined) {
    assert.match(
      meaning!,
      /^This check ended before it could judge the change: nothing says that the change is at fault\. /,
    );
    return `the check ${check_not_established} judged nothing`;
  }
  assert.equal(meaning, undefined);
  const statuses = (list: { id: string; status: string }[] = []) =>
    list.map(({ id, status }) => `${id} ${status}`);
  const reasons = [
    ...failed_checks.map((name) => name + ' failed'),
    ...not_established_checks.map((name) => name + ' not established'),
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
    'error TS2322',
    'change.ts',
  ])
    assert.ok(!JSON.stringify([ended?.said, ended?.summaries]).includes(text), text);
});

Then('Step prints the summary of each of these passes before its line', function () {
  const { ended } = hosted(this);
  const lines = ended?.said.map((line) => JSON.parse(line) as Said).filter(({ build_pass }) => build_pass);
  assert.deepEqual(
    ended?.summaries.map(({ record, outcome }) => [record, outcome]),
    lines?.map(({ build_pass, outcome }) => [`steps/${build_pass}/record.json`, outcome]),
  );
});

/** What the log says it kept, once for each pass that was not accepted: the list of the files, or why there is none. */
function evidenceOf(build: HostedBuild): unknown[] {
  const said = build.ended!.said.map((line) => JSON.parse(line) as Said);
  const kept = said.map(({ evidence }) => evidence).filter((evidence) => evidence !== undefined);
  assert.equal(
    kept.length,
    said.filter(({ build_pass, outcome }) => build_pass && outcome !== 'passed').length,
  );
  return kept;
}

Then('the job leaves no evidence', function () {
  evidenceOf(hosted(this));
  assert.ok(!existsSync(uploaded(hosted(this), 'refused-build')));
});

Then('its log says that the evidence of the last refusal is {string}', function (kept: string) {
  assert.equal(evidenceOf(hosted(this)).at(-1), kept);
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
    // Detached maintenance can still write objects/info/packs when the scenario removes this reader.
    gitInFixture(reader, [
      'fetch',
      '-q',
      '--no-auto-maintenance',
      join(evidence, 'work.bundle'),
      'step/' + STEP,
    ]);
    const kept = passes.split(', ').flatMap((name) => {
      const record = JSON.parse(gitInFixture(reader, ['show', `FETCH_HEAD:steps/${name}/record.json`])) as {
        outcome: string;
        kept: { run: string; files: Record<string, string> };
      };
      assert.equal(
        record.outcome,
        reason === 'BUILD_CHECK_NOT_ESTABLISHED' && name === passes.split(', ').at(-1)
          ? 'not_established'
          : 'refused',
      );
      const { run, files } = record.kept;
      const folder = `steps/${run}/${name}/`;
      for (const [file, digest] of Object.entries(files)) {
        const text = readFileSync(join(evidence, folder, file));
        assert.equal(createHash('sha256').update(text).digest('hex'), digest, file);
      }
      return [...Object.keys(files), 'pass.commit.json'].map((file) => folder + file);
    });
    const files = ['refusal.json', 'work.bundle', ...kept].sort();
    assert.deepEqual(filesUnder(evidence), files);
    const said = evidenceOf(build).findLast((kept) => Array.isArray(kept)) as string[];
    assert.deepEqual(said.toSorted(), files);
    const lines = build.ended!.said.map((line) => JSON.parse(line) as Said);
    assert.deepEqual(JSON.parse(readFileSync(join(evidence, 'refusal.json'), 'utf8')), {
      step: STEP,
      start: build.start,
      reason,
      passes: passes.split(', ').map((name) => lines.find(({ build_pass }) => build_pass === name)),
    });
  },
);

/** What a check of a pass printed, as the evidence of the job keeps it. */
function printedBy(build: HostedBuild, check: string, pass: string): string {
  const evidence = uploaded(build, 'refused-build');
  const [file] = filesUnder(evidence).filter((path) => path.endsWith(`/${pass}/check.${check}.json`));
  return (JSON.parse(readFileSync(join(evidence, file!), 'utf8')) as { output: string }).output;
}

Then(
  'that evidence holds the output of the check {string} of the pass {string}:',
  function (this: ArchitectWorld, check: string, pass: string, text: string) {
    assert.equal(printedBy(hosted(this), check, pass), text === '' ? '' : text + '\n');
  },
);

Then('the review reads in the output of a check:', function (this: ArchitectWorld, text: string) {
  const { reviewed } = hosted(this).ended!;
  assert.equal(reviewed.length, 1);
  // A brief quotes an output as one JSON string.
  assert.ok(reviewed[0]!.includes(JSON.stringify(text).slice(1, -1)), reviewed[0]!);
});

Then(
  'that evidence holds the output of the check {string} of the pass {string}, which the builder of {string} reads:',
  function (this: ArchitectWorld, check: string, pass: string, next: string, text: string) {
    const build = hosted(this);
    const output = printedBy(build, check, pass);
    assert.ok(output.includes(text), output);
    assert.equal(next, STEP + '-p2');
    assert.equal(build.ended!.briefs.length, 2);
    // A brief quotes an output as one JSON string.
    assert.ok(build.ended!.briefs[1]!.includes(JSON.stringify(output)), build.ended!.briefs[1]!);
  },
);
