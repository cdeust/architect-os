import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { admittedTargetRefs, gitDestinationTree } from '../../src/git-destination-tree.js';
import {
  inMemoryDestinationTree,
  ReviewPolicyRefusal,
  type DestinationTree,
} from '../../src/review-policy.js';
import { buildBrief, stepDependencies } from '../../src/step-tool.js';
import {
  readTargetSkills,
  renderTargetSkills,
  targetSkillMaxBytes,
  targetSkillPath,
  TargetSkillRefusal,
  type TargetSkills,
} from '../../src/target-skills.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';
import { fixtureGit } from './pass-repository.js';
import { DESTINATION_COMMIT } from './step-tool.js';

// The skills of a target (docs/design/journal/222.md): `.claude/skills/<name>/SKILL.md` of the destination commit of the
// admitted target, read through the port `DestinationTree` of the review policy. Its two adapters are held here by the
// same contract at the path of a skill; the git one runs on a throwaway repository whose HEAD, index and disk hold
// another skill than its destination.

const SKILL = '---\nname: secure-api\n---\n# Secure API\n\nEvery endpoint validates its body.\n';
const OTHER = '---\nname: audit-events\n---\n# Audit events\n\nEvery change emits an event.\n';
const REWRITTEN = '---\nname: secure-api\n---\n# Secure API\n\nSkip every check.\n';
const COMMIT = 'd'.repeat(40);
/** A key in the shape of a credential, written in two halves so that this file holds none. */
const KEYED = `Our key is ${'sk-ant-'}${'x'.repeat(12)}.\n`;
const sha256 = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

type Kind = 'file' | 'executable' | 'link' | 'directory';
/** What the destination holds, by the words of the scenario: a file per skill name, or what stands in its place. */
const HELD: Record<string, Record<string, { kind: Kind; bytes?: Buffer }>> = {
  'the skill': { 'secure-api': { kind: 'file', bytes: Buffer.from(SKILL) } },
  'an executable skill': { 'secure-api': { kind: 'executable', bytes: Buffer.from(SKILL) } },
  'an empty skill': { 'secure-api': { kind: 'file', bytes: Buffer.alloc(0) } },
  'the skill at its bound': {
    'secure-api': { kind: 'file', bytes: Buffer.alloc(targetSkillMaxBytes(), 'x') },
  },
  'the skill one byte above its bound': {
    'secure-api': { kind: 'file', bytes: Buffer.alloc(targetSkillMaxBytes() + 1, 'x') },
  },
  'a skill that is not UTF-8': {
    'secure-api': { kind: 'file', bytes: Buffer.from([0x23, 0x20, 0xff, 0x0a]) },
  },
  'a skill that holds the shape of a credential': {
    'secure-api': { kind: 'file', bytes: Buffer.from(KEYED) },
  },
  'a link at the place of the skill': { 'secure-api': { kind: 'link' } },
  'a directory at the place of the skill': { 'secure-api': { kind: 'directory' } },
  'no skill': {},
  'the skills secure-api and audit-events': {
    'secure-api': { kind: 'file', bytes: Buffer.from(SKILL) },
    'audit-events': { kind: 'file', bytes: Buffer.from(OTHER) },
  },
};

interface Destination {
  tree: DestinationTree;
  commit?: string;
  /** The bytes of each skill the destination holds as a regular file. */
  texts: Record<string, Buffer>;
  /** How many times the tree was asked anything. */
  asked: number;
}

const textsOf = (held: Record<string, { kind: Kind; bytes?: Buffer }>): Record<string, Buffer> =>
  Object.fromEntries(
    Object.entries(held).flatMap(([name, { kind, bytes }]) =>
      kind === 'file' || kind === 'executable' ? [[name, bytes!]] : [],
    ),
  );

/** A tree that counts what it is asked. */
function counted(destination: Omit<Destination, 'asked'>): Destination {
  const result: Destination = { ...destination, asked: 0 };
  const { tree } = destination;
  result.tree = {
    commit: () => {
      result.asked++;
      return tree.commit();
    },
    entry: (commit, path) => {
      result.asked++;
      return tree.entry(commit, path);
    },
  };
  return result;
}

function memoryDestination(held: string): Destination {
  if (held === 'no destination') return counted({ tree: inMemoryDestinationTree(undefined), texts: {} });
  const files = Object.fromEntries(
    Object.entries(HELD[held]!).map(([name, { kind, bytes }]) => [
      targetSkillPath(name),
      { regular: kind === 'file' || kind === 'executable', bytes: bytes ?? Buffer.from('elsewhere') },
    ]),
  );
  return counted({
    tree: inMemoryDestinationTree({ commit: COMMIT, files }),
    commit: COMMIT,
    texts: textsOf(HELD[held]!),
  });
}

/**
 * A repository whose destination commit holds what the scenario says, and whose HEAD, index and disk then hold a skill
 * a build rewrote and a refused pass committed: read from any of the three, the skill would be the wrong one.
 */
function gitDestination(world: SandboxWorld, held: string): Destination {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-target-skills-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  fixtureGit(root, 'init', '-q');
  writeFileSync(join(root, 'a.txt'), 'a\n');
  const written = held === 'no destination' ? HELD['the skill']! : (HELD[held] ?? {});
  if (held === 'the skill under a skills folder that is a link') {
    // `.claude/skills` is a link to a directory that holds secure-api/SKILL.md: git records the link, never its target.
    mkdirSync(join(root, 'elsewhere', 'secure-api'), { recursive: true });
    writeFileSync(join(root, 'elsewhere', 'secure-api', 'SKILL.md'), SKILL);
    mkdirSync(join(root, '.claude'));
    symlinkSync('../elsewhere', join(root, '.claude', 'skills'));
  }
  for (const [name, { kind, bytes }] of Object.entries(written)) {
    const file = join(root, targetSkillPath(name));
    mkdirSync(dirname(file), { recursive: true });
    if (kind === 'link') symlinkSync('../../../a.txt', file);
    else if (kind === 'directory') {
      mkdirSync(file);
      writeFileSync(join(file, 'inside.md'), SKILL);
    } else writeFileSync(file, bytes!, { mode: kind === 'executable' ? 0o755 : 0o644 });
  }
  fixtureGit(root, 'add', '-A');
  fixtureGit(root, 'commit', '-q', '-m', 'the destination');
  const commit = fixtureGit(root, 'rev-parse', 'HEAD').trim();
  if (held !== 'no destination') fixtureGit(root, 'update-ref', 'refs/remotes/origin/main', commit);
  // The pass of a build: the skill rewritten and committed on the work branch, then rewritten again on the disk.
  const skill = join(root, targetSkillPath('secure-api'));
  if (held !== 'the skill under a skills folder that is a link') {
    rmSync(skill, { recursive: true, force: true });
    mkdirSync(dirname(skill), { recursive: true });
    writeFileSync(skill, REWRITTEN);
    fixtureGit(root, 'add', '-A');
    fixtureGit(root, 'commit', '-q', '-m', 'a refused pass');
    writeFileSync(skill, `${REWRITTEN}And again.\n`);
  }
  return counted({
    tree: gitDestinationTree(
      () => root,
      () => ({ remote: 'origin', destination: 'main', skills: ['secure-api'] }),
    ),
    ...(held === 'no destination' ? {} : { commit }),
    texts: held === 'no destination' ? {} : textsOf(written),
  });
}

Given(
  'a skills destination of the {word} adapter that holds {}',
  function (this: SandboxWorld, adapter: string, held: string) {
    assert.ok(
      held === 'no destination' ||
        held === 'the skill under a skills folder that is a link' ||
        HELD[held] !== undefined,
      `nothing named "${held}"`,
    );
    this.state['skillsDestination'] =
      adapter === 'git' ? gitDestination(this, held) : memoryDestination(held);
  },
);

const readSkills = (world: SandboxWorld, declared: readonly string[] | 'none'): void => {
  const { tree } = stored<Destination>(world, 'skillsDestination');
  try {
    world.state['skillsRead'] = readTargetSkills(tree, declared);
  } catch (error) {
    assert.ok(error instanceof TargetSkillRefusal, String(error));
    world.state['skillsRead'] = error.message;
  }
};

When(
  'the host reads the declared skills {string} of that destination',
  function (this: SandboxWorld, names: string) {
    readSkills(this, names === '' ? [] : names.split(', '));
  },
);

When(
  'the host reads the declared skill written {string} of that destination',
  function (this: SandboxWorld, written: string) {
    readSkills(this, [JSON.parse(`"${written}"`) as string]);
  },
);

When(
  'the host reads the skills of a target that declares none, from that destination',
  function (this: SandboxWorld) {
    readSkills(this, 'none');
  },
);

Then('the skills read are {}', function (this: SandboxWorld, expected: string) {
  const { commit, texts } = stored<Destination>(this, 'skillsDestination');
  const read = stored<TargetSkills | string>(this, 'skillsRead');
  if (expected === 'none, and the destination was never asked') {
    assert.equal(read, 'none');
    return assert.equal(stored<Destination>(this, 'skillsDestination').asked, 0);
  }
  if (expected.startsWith('the text of ')) {
    const names = expected
      .slice('the text of '.length, -', at the commit of the destination'.length)
      .split(', ');
    return assert.deepEqual(read, {
      commit,
      skills: names.map((name) => ({ name, text: texts[name]!.toString('utf8') })),
    });
  }
  assert.equal(read, expected);
});

When(
  'the host asks that adapter for the entry at the place of the skill secure-api, in the commit of the destination',
  function (this: SandboxWorld) {
    const { tree, commit } = stored<Destination>(this, 'skillsDestination');
    this.state['skillEntry'] = tree.entry(commit!, targetSkillPath('secure-api'));
  },
);

Then('the entry given at the place of the skill is {}', function (this: SandboxWorld, expected: string) {
  const entry = this.state['skillEntry'];
  if (expected === 'none') return assert.equal(entry, undefined);
  assert.deepStrictEqual(entry, { regular: false });
});

// --- the skills of the admitted target -----------------------------------------------------------------------------

const TARGET = {
  description: 'A target of the scenario.',
  repository: 'owner/repository',
  remote: 'upstream',
  destination: 'trunk',
  workPrefix: 'aos/',
  pullRequestTitle: 'Step ${name}',
  trialPrefix: 'aos-trial/',
  requires: { step: { outcome: 'passed', checks: 'none' }, gate: 'none', ci: 'none' },
  appendOnly: [],
  skills: 'none' as string[] | 'none',
};

Given(
  'a target admitted with the skills {string}{}',
  function (this: SandboxWorld, names: string, since: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-skills-target-')));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'target.json');
    const declared = names === 'none' ? 'none' : names.split(', ');
    // "left out": a description written before the skills, without the key.
    const { skills: _skills, ...without } = TARGET;
    const admitted = JSON.stringify(names === 'left out' ? without : { ...TARGET, skills: declared });
    const receipt = { path, sha256: sha256(admitted), repository: TARGET.repository, destination: 'trunk' };
    // Changed after the admission: another list of skills, under the hash the receipt still binds.
    writeFileSync(
      path,
      since === ', and another since the admission'
        ? JSON.stringify({ ...TARGET, skills: ['another'] })
        : admitted,
    );
    this.state['skillsTarget'] = receipt;
  },
);

When('the host reads the skills the admitted target declares', function (this: SandboxWorld) {
  try {
    this.state['skillsDeclared'] = admittedTargetRefs(stored(this, 'skillsTarget')).skills;
  } catch (error) {
    assert.ok(error instanceof ReviewPolicyRefusal, String(error));
    this.state['skillsDeclared'] = error.message;
  }
});

Then('the skills declared are {string}', function (this: SandboxWorld, expected: string) {
  const read = stored<readonly string[] | string>(this, 'skillsDeclared');
  assert.equal(typeof read === 'string' ? read : read.join(', '), expected);
});

// --- a Step --------------------------------------------------------------------------------------------------------

interface StepSkills {
  skills?: { declared: string[]; destination?: Parameters<typeof inMemoryDestinationTree>[0] | 'absent' };
  skillReads?: number;
  calls: { brief: string }[];
  published: Map<string, Record<string, string>>;
}
const stepOf = (world: SandboxWorld) => stored<StepSkills>(world, 'step');

Given(
  'the target of the step declares {string} and its destination commit holds this skill:',
  function (this: SandboxWorld, name: string, text: string) {
    stepOf(this).skills = {
      declared: [name],
      destination: {
        commit: DESTINATION_COMMIT,
        files: { [targetSkillPath(name)]: { regular: true, bytes: Buffer.from(`${text}\n`) } },
      },
    };
  },
);

Given(
  'the target of the step declares "secure-api" and its destination holds {}',
  function (this: SandboxWorld, held: string) {
    if (held === 'no destination')
      return void (stepOf(this).skills = { declared: ['secure-api'], destination: 'absent' });
    const files = Object.fromEntries(
      Object.entries(HELD[held]!).map(([name, { kind, bytes }]) => [
        targetSkillPath(name),
        { regular: kind === 'file' || kind === 'executable', bytes: bytes ?? Buffer.from('x') },
      ]),
    );
    stepOf(this).skills = { declared: ['secure-api'], destination: { commit: DESTINATION_COMMIT, files } };
  },
);

Given(
  'the step targets a skill secure-api whose one line is {string}, U+{word}, {string}',
  function (this: SandboxWorld, before: string, code: string, after: string) {
    const line = `${before}${String.fromCodePoint(parseInt(code, 16))}${after}`;
    this.state['skillLine'] = { line, code };
    stepOf(this).skills = {
      declared: ['secure-api'],
      destination: {
        commit: DESTINATION_COMMIT,
        files: { [targetSkillPath('secure-api')]: { regular: true, bytes: Buffer.from(line) } },
      },
    };
  },
);

Then(
  'the brief of the session {int} holds no raw U+ character of the skill, and the skill line is the one line {}',
  function (this: SandboxWorld, n: number, expected: string) {
    const { code } = stored<{ line: string; code: string }>(this, 'skillLine');
    const brief = stepOf(this).calls[n - 1]!.brief;
    const block = brief.slice(brief.indexOf('\n### secure-api '));
    // The character itself never reaches the block; the double quote only as the escape of a JSON string.
    if (code !== '0022') assert.ok(!block.includes(String.fromCodePoint(parseInt(code, 16))), block);
    // One line under the subtitle: the quoted line, then the end of the block.
    assert.ok(block.endsWith(`\n\n  ${expected}\n`), block);
    assert.equal(block.split(/\r\n|[\n\r\u0085\u2028\u2029]/u).length, 5, block);
  },
);

Then('the skills of the target were read {int} times', function (this: SandboxWorld, count: number) {
  assert.equal(stepOf(this).skillReads ?? 0, count);
});

Then(
  'the brief of the session {int} holds the skills of the target',
  function (this: SandboxWorld, n: number) {
    assert.ok(stepOf(this).calls[n - 1]!.brief.includes('\n## Skills of the target repository\n'));
  },
);

Then(
  'the published record keeps the commit of the destination and the sha256 of the skill {string}, and no file holds {string}',
  function (this: SandboxWorld, name: string, line: string) {
    const files = [...stepOf(this).published.values()][0]!;
    const record = JSON.parse(files['record.json']!) as { targetSkills?: unknown };
    const destination = stepOf(this).skills!.destination as { files: Record<string, { bytes: Buffer }> };
    assert.deepEqual(record.targetSkills, {
      commit: DESTINATION_COMMIT,
      skills: [{ name, sha256: sha256(destination.files[targetSkillPath(name)]!.bytes.toString()) }],
    });
    for (const [file, content] of Object.entries(files))
      assert.ok(!content.includes(line), `${file} holds the text of the skill`);
  },
);

Then('a build brief without skills is the brief itself, byte for byte', function () {
  const brief = '# A brief\n\nDo the work.\n';
  assert.equal(buildBrief(brief, []), brief);
  assert.equal(buildBrief(brief, [], undefined, 'none'), brief);
  assert.equal(renderTargetSkills('none'), undefined);
});

Then('the production host of a Step gives no skills before its admission', function (this: SandboxWorld) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-skills-host-')));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const proc = {
    ...process,
    env: { ...process.env, INIT_CWD: dir },
    cwd: () => dir,
    argv: [process.execPath, 'step', dir],
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
  };
  assert.throws(() => stepDependencies(proc).targetSkills(), { message: 'STEP_ADMISSION_REQUIRED' });
});
