import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CREDENTIAL_SHAPES,
  credentialShapesFile,
  findCredential,
  findCredentialInBytes,
  readCredentialShapes,
  type CredentialShape,
} from '../../src/credential-shapes.js';
import { Given, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';
import { withInput } from '../../src/child-input.js';

/**
 * The text of a step: `{U+200B}` in the feature is the code point it names, a zero width space. A JSON escape would
 * not do: the guard of the repository reads them (`findWrittenCredential`), and no file holds the shape of a credential.
 */
const text = (raw: string): string =>
  raw.replace(/\{U\+([0-9A-F]{4,6})\}/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));

const GUARD = join(ROOT, '.github', 'claude-review', 'comment-guard.py');
const SHAPES = join(ROOT, '.github', 'claude-review', 'credential-shapes.json');
const CREDENTIAL = 'The comment holds the shape of a credential. Do not quote a key or a token.';
const UNREADABLE = 'The guard could not read this call.';

/**
 * The guard as Claude Code runs it (.github/claude-review/managed-settings.json): python in isolated mode, the call of
 * an inline comment on stdin; its reason, or '' when it lets the comment through. `guard` is the path of the guard,
 * which reads the shapes beside itself.
 */
function guardReason(body: string, guard = GUARD): string {
  const call = JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'mcp__github_inline_comment__create_inline_comment',
    tool_input: { path: 'a.ts', line: 1, body },
  });
  const run = withInput(call, (stdin) =>
    spawnSync('python3', ['-I', guard], {
      stdio: [stdin],
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    }),
  );
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout.trim();
  if (out === '') return '';
  return (JSON.parse(out) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput
    .permissionDecisionReason;
}

When('the committed credential shapes are loaded', function () {
  assert.equal(credentialShapesFile(), SHAPES);
  assert.deepEqual(CREDENTIAL_SHAPES, readCredentialShapes());
  this.state['credential shapes'] = CREDENTIAL_SHAPES;
});

Then('the credential shapes are {string}', function (names: string) {
  const shapes = stored<CredentialShape[]>(this, 'credential shapes');
  assert.equal(shapes.map(({ name }) => name).join(' '), names);
});

Then('the text {string} holds the credential {string}', function (raw: string, name: string) {
  assert.equal(findCredential(text(raw)), name);
});

Then('the text {string} holds no credential', function (raw: string) {
  assert.equal(findCredential(text(raw)), undefined);
});

Then('the guard of the comments refuses the text {string} as a credential', function (raw: string) {
  assert.equal(guardReason(text(raw)), CREDENTIAL);
});

Then('the guard of the comments lets the text {string} through', function (raw: string) {
  assert.equal(guardReason(text(raw)), '');
});

type Json = Record<string, unknown>;
const json = (change: (file: Json) => void) => (original: string) => {
  const file = JSON.parse(original) as Json;
  change(file);
  return JSON.stringify(file);
};
const shapesOf = (file: Json) => file['shapes'] as Json[];

/** Each change of a copy of the committed file, as a function of its text: a text, or bytes. */
const CHANGES: Record<string, (original: string) => string | Buffer> = {
  nothing: (original) => original,
  'text that is not JSON': (original) => original.slice(0, -3),
  'a byte order mark': (original) => `﻿${original}`,
  'bytes that are not UTF-8': (original) => Buffer.concat([Buffer.from(original), Buffer.from([0xff])]),
  'a list at the top': (original) => `[${original}]`,
  'an unknown key at the top': json((file) => (file['version'] = 1)),
  'no normalisation': json((file) => delete file['normalisation']),
  'another normalisation': json((file) => (file['normalisation'] = 'nfc')),
  'no shape': json((file) => (file['shapes'] = [])),
  'shapes that are not a list': json((file) => (file['shapes'] = { a: 1 })),
  'a shape that is not an object': json((file) => ((shapesOf(file) as unknown[])[0] = 'sk-ant-')),
  'an unknown key in a shape': json((file) => (shapesOf(file)[0]!['flags'] = 'i')),
  'a shape without a pattern': json((file) => delete shapesOf(file)[0]!['pattern']),
  'a name that is not a string': json((file) => (shapesOf(file)[0]!['name'] = 7)),
  'a pattern that is not a string': json((file) => (shapesOf(file)[0]!['pattern'] = 7)),
  'a name in capitals': json((file) => (shapesOf(file)[0]!['name'] = 'Anthropic')),
  'a name that starts with a dash': json((file) => (shapesOf(file)[0]!['name'] = '-key')),
  'an empty name': json((file) => (shapesOf(file)[0]!['name'] = '')),
  'a pattern with a backslash': json((file) => (shapesOf(file)[0]!['pattern'] = 'sk-ant-oat\\d{2}')),
  'a pattern with a dot': json((file) => (shapesOf(file)[0]!['pattern'] = 'sk-ant-.{8,}')),
  'an empty pattern': json((file) => (shapesOf(file)[0]!['pattern'] = '')),
  'a pattern that does not compile': json((file) => (shapesOf(file)[0]!['pattern'] = 'sk-ant-[a-z')),
  'a name that ends with a capital': json((file) => (shapesOf(file)[0]!['name'] = 'keyA')),
  'a shape that lists its two keys': json((file) => ((shapesOf(file) as unknown[])[0] = ['name', 'pattern'])),
  'no file beside the guard': () => '',
  'two shapes of the same name': json((file) => (shapesOf(file)[1]!['name'] = shapesOf(file)[0]!['name'])),
};

Given('a copy of the committed credential shapes with the change {string}', function (change: string) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-shapes-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(GUARD, join(dir, 'comment-guard.py'));
  if (change === 'no file beside the guard') rmSync(join(dir, 'credential-shapes.json'), { force: true });
  else writeFileSync(join(dir, 'credential-shapes.json'), CHANGES[change]!(readFileSync(SHAPES, 'utf8')));
  this.state['shapes copy'] = dir;
});

/** What each reader makes of the copy: true when it reads it, false when it refuses it. */
const READERS: Record<string, (dir: string) => boolean> = {
  'TypeScript module': (dir) => {
    try {
      readCredentialShapes(join(dir, 'credential-shapes.json'));
      return true;
    } catch {
      return false;
    }
  },
  guard: (dir) => {
    // A body with no credential: a copy that the guard reads lets it through, one it cannot read refuses it.
    const reason = guardReason('a plain comment', join(dir, 'comment-guard.py'));
    assert.ok(reason === '' || reason === UNREADABLE, reason);
    return reason === '';
  },
};

Then('the {} accepts the credential shapes copy', function (this: SandboxWorld, reader: string) {
  assert.equal(READERS[reader]!(stored<string>(this, 'shapes copy')), true);
});

Then('the {} refuses the credential shapes copy', function (this: SandboxWorld, reader: string) {
  assert.equal(READERS[reader]!(stored<string>(this, 'shapes copy')), false);
});

/**
 * The bytes of a file a scenario names: `utf8: <text>`, `utf16le: <text>`, `utf16be: <text>` (the text as JSON string
 * content, like `text`), or `hex: <part> then <part>…`, a part being hexadecimal digits (spaces allowed) or a text.
 */
function fileBytes(raw: string): Buffer {
  const [, encoding, rest] = /^(utf8|utf16le|utf16be|hex):(?: (.*))?$/.exec(raw) as unknown as [
    string,
    string,
    string?,
  ];
  const body = rest ?? '';
  if (encoding === 'utf8') return Buffer.from(text(body), 'utf8');
  if (encoding === 'utf16le') return Buffer.from(text(body), 'utf16le');
  if (encoding === 'utf16be') return Buffer.from(text(body), 'utf16le').swap16();
  return Buffer.concat(
    body
      .split(' then ')
      .map((part) =>
        /^[0-9a-f ]+$/.test(part) ? Buffer.from(part.replaceAll(' ', ''), 'hex') : Buffer.from(text(part)),
      ),
  );
}

Then('the bytes of {string} hold the credential {string}', function (raw: string, name: string) {
  assert.equal(findCredentialInBytes(fileBytes(raw)), name);
});

Then('the bytes of {string} hold no credential', function (raw: string) {
  assert.equal(findCredentialInBytes(fileBytes(raw)), undefined);
});
