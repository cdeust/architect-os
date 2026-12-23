// A repository whose commits hold specimens, as `main` and as a branch have them (journal, §433): the committed launcher
// and inputs, each specimen held on its current bytes, then what a branch changes. Shared by the scenarios of the sources
// and by those of the command that specimens.yml runs.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { decisionsIn } from '@architect-os/contracts';
import type { PlayedReplay } from '../../src/hosted-specimens.js';
import { launcherFilesOf, launcherPath, type Specimen } from '../../src/specimen-tool.js';
import { ROOT, type SandboxWorld } from './helpers.js';
import { fixtureGit } from './pass-repository.js';
import { evidenceFor, heldSpecimens, type HeldSpecimens } from './specimen-fixture.js';

export const SANDBOX = 'packages/sandbox';
export const BRIEF = `${SANDBOX}/specimens/review-anchor/brief.md`;
export const PROOF = 'rHeld01.review-anchor.claude-opus-5-5.json';
export const EVIDENCE = `${SANDBOX}/specimens/evidence/${PROOF}`;
export const REGISTER = `${SANDBOX}/specimens/results.jsonl`;
const committed = (path: string) => readFileSync(join(ROOT, path), 'utf8');
/** The committed specimens, each held on its current bytes: the same for every scenario, which changes a copy. */
let ledger: HeldSpecimens | undefined;
const held = (): HeldSpecimens => (ledger ??= heldSpecimens());
export const decide = decisionsIn(committed('rattle/tables/specimen_replay.tsv'));

/** A program of `main`, which no specimen names. */
const HOOK = '.claude/hooks/check.sh';

/** What a commit holds at a path: a text, bytes, or a link to another file of it. */
export type Content = string | Buffer | { readonly link: string };
export type Files = Map<string, Content>;

/** The files of the specimens as `main` has them, each held on its current bytes. */
export function filesOfMain(): Files {
  const files: Files = new Map([
    ['package-lock.json', committed('package-lock.json')],
    [HOOK, 'exit 0\n'],
  ]);
  const add = (path: string) => files.set(path, committed(path));
  for (const specimen of held().specimens()) {
    for (const input of [specimen.brief, specimen.patch ?? specimen.brief])
      add(`${SANDBOX}/specimens/${input}`);
    const read = (file: string) => committed(posix.join(SANDBOX, file));
    for (const key of Object.keys(launcherFilesOf(specimen, read)))
      add(posix.join(SANDBOX, launcherPath(key)));
  }
  for (const [name, text] of held().files) files.set(`${SANDBOX}/specimens/${name}`, text);
  return files;
}

export const textAt = (files: Files, path: string): string => {
  const text = files.get(path);
  assert.equal(typeof text, 'string', `no text at ${path}`);
  return text as string;
};
export const edit = (path: string, change: (text: string) => string) => (files: Files) =>
  void files.set(path, change(textAt(files, path)));
export const editJson = (path: string, change: (file: any) => void) =>
  edit(path, (text) => {
    const file = JSON.parse(text);
    change(file);
    return JSON.stringify(file, null, 2);
  });
export const at = (file: string) => `${SANDBOX}/${file}`;
export const specimenOf = (id: string): Specimen =>
  held()
    .specimens()
    .find((specimen) => specimen.id === id)!;
/** The lines of the register that `kept` keeps, by the specimen and the run of each. */
const register = (kept: (specimen: string, run: string) => boolean) =>
  edit(REGISTER, (text) =>
    text
      .split('\n')
      .filter((line) => {
        const { specimen, run } = line === '' ? {} : JSON.parse(line);
        return specimen === undefined || kept(specimen, run);
      })
      .join('\n'),
  );

const SDK = 'node_modules/@anthropic-ai/claude-agent-sdk';
/** The package of the Claude Code of this machine, and what a lock file says of it when a branch moves it. */
export const NATIVE = `${SDK}-${process.platform}-${process.arch}`;
const pinned = (version: string | undefined, asked: string | undefined) =>
  editJson('package-lock.json', ({ packages }) => {
    packages[SDK].optionalDependencies[NATIVE.slice('node_modules/'.length)] = asked;
    packages[NATIVE] = version && {
      version,
      resolved: 'https://other.invalid/a.tgz',
      integrity: 'sha512-AA==',
    };
  });

const specimensFile = at('specimens/specimens.json');
/** The clean review of CI takes `files` from the root of the branch, beside those that steer it. */
export const steeredBy = (added: Record<string, string>) => (files: Files) => {
  editJson(specimensFile, ({ specimens }) => {
    specimens
      .find(({ id }: Specimen) => id === 'ci-review-clean-2')
      .steering.push(...(Object.keys(added).length > 0 ? Object.keys(added) : [HOOK]));
  })(files);
  for (const [path, text] of Object.entries(added)) files.set(path, text);
};
/** A commit that a pull request holds, and `main` does not. */
export const STRANGE = 'f'.repeat(40);

const BRANCHES: Record<string, (files: Files) => void> = {
  'nothing changes': () => undefined,
  'an evidence file and a brief are removed': (files) => {
    files.delete(EVIDENCE);
    files.delete(BRIEF);
  },
  'an evidence file and a brief are links': (files) => {
    files.set(EVIDENCE, { link: 'other.json' });
    files.set(BRIEF, { link: 'other.md' });
  },
  'an evidence file and a brief are no UTF-8': (files) => {
    files.set(EVIDENCE, Buffer.from([0xff]));
    files.set(BRIEF, Buffer.from([0xff]));
  },
  'the prompt of the reviews changes': edit(at('prompts/review.md'), (text) => `${text}One line more.\n`),
  'the fresh reads answer in another shape': editJson(at('prompts/fresh-inputs.schema.json'), (schema) => {
    schema.description = 'Another shape.';
  }),
  'the reviews of CI answer in another shape': editJson(
    '.github/claude-review/review.schema.json',
    (schema) => {
      schema.description = 'Another shape.';
    },
  ),
  'a scout has one replay fewer': register(
    (specimen, run) => specimen !== 'scout-anchor' || run !== 'rHeld02',
  ),
  'a scout missed': (files) => {
    const { text, record } = evidenceFor(specimenOf('scout-anchor'), 'claude-sonnet-5-5', 'rFresh1', true);
    files.set(at('specimens/evidence/rFresh1.scout-anchor.claude-sonnet-5-5.json'), text);
    files.set(REGISTER, `${textAt(files, REGISTER)}${JSON.stringify(record)}\n`);
  },
  'a replay lost its evidence': (files) => void files.delete(EVIDENCE),
  'the profile of the builds opens the network': editJson(at('profiles/builder.json'), (profile) => {
    profile.srt.network.allowedDomains.push('example.com');
  }),
  'the profile of the builds closes a folder more': editJson(at('profiles/builder.json'), (profile) => {
    profile.srt.filesystem.denyRead.push('${home}/.more');
  }),
  'the settings of the review of CI let Bash through': editJson(
    '.github/claude-review/managed-settings.json',
    ({ permissions }) => {
      permissions.deny = permissions.deny.filter((rule: string) => rule !== 'Bash');
    },
  ),
  'the builds take a profile of their own': (files) => {
    files.set(at('profiles/own.json'), textAt(files, at('profiles/builder.json')));
    editJson(at('code.json'), (tool) => (tool.profile = 'own'))(files);
  },
  'a review of CI takes a program of main': steeredBy({}),
  'a review of CI takes a program of main that the branch changes': steeredBy({ [HOOK]: 'exit 1\n' }),
  'a review of CI takes settings that main has not': steeredBy({
    '.claude/settings.local.json': '{"permissions": {"allow": ["Bash"]}}\n',
    '.mcp.json': '{"mcpServers": {}}\n',
  }),
  'the reviews start from a commit that main has not': editJson(specimensFile, ({ specimens }) => {
    specimens.find(({ id }: Specimen) => id === 'review-anchor').base = STRANGE;
  }),
  'the reviews ask for 300 replays': editJson(specimensFile, ({ specimens }) => {
    specimens.find(({ id }: Specimen) => id === 'review-anchor').threshold.replays = 300;
  }),
  'another Claude Code is pinned': pinned('9.8.7', '9.8.7'),
  'the Claude Code pinned is not the one its SDK asks for': pinned('9.8.7', '9.8.6'),
  'the Claude Code pinned is another package': pinned('npm:other@9.8.7', 'npm:other@9.8.7'),
  'no Claude Code is pinned': pinned(undefined, undefined),
  'the scouts and the reviews have no replay': register(
    (specimen) => specimen !== 'scout-anchor' && specimen !== 'review-anchor',
  ),
};

/** The files of a branch where `what` is so. */
export function filesOfBranch(what: string): Files {
  const change = BRANCHES[what];
  assert.ok(change !== undefined, `no branch where "${what}"`);
  const files = filesOfMain();
  change(files);
  return files;
}

/** Writes `files` in the checkout `root` and commits them. */
export function commitFiles(root: string, files: Files, message: string): void {
  for (const [path, content] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    if (typeof content === 'object' && 'link' in content) symlinkSync(content.link, join(root, path));
    else writeFileSync(join(root, path), content);
  }
  fixtureGit(root, 'add', '-A');
  fixtureGit(root, 'commit', '-q', '-m', message);
}

/** A repository whose one commit holds `files`; its sources are read as `main` reads those of a branch. */
export function commitOf(world: SandboxWorld, files: Files): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-hosted-specimens-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  fixtureGit(root, 'init', '-q');
  commitFiles(root, files, 'the branch');
  return root;
}
export const headOf = (root: string) => fixtureGit(root, 'rev-parse', 'HEAD').trim();

/** What a session of `id` leaves for `model` under the run `run`. */
export function playedReplay(id: string, model: string, run: string, missed = false): PlayedReplay {
  const { text, record } = evidenceFor(specimenOf(id), model, run, missed);
  return { line: JSON.stringify(record), evidence: text };
}
