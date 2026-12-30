import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { z } from 'zod';
import { ROOT, Then } from './helpers.js';

// Closed: any other key is refused, among them those that name a command Claude Code starts by itself, and any other
// plugin. The two plugins have hooks of their own: they run from the user's plugin folder, never from the checkout.
const SettingsSchema = z.strictObject({
  $schema: z.string(),
  enabledPlugins: z.strictObject({
    'security-guidance@claude-plugins-official': z.literal(true),
    'claude-security@claude-plugins-official': z.literal(true),
  }),
  permissions: z.strictObject({ allow: z.array(z.string()), deny: z.array(z.string()) }),
});
const committed = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as Record<string, unknown>;

// "Read and Edit" in "Configure permissions" (code.claude.com/docs/en/permissions.md, read on 28 December 2026): a rule
// `Edit(/path)` of the project settings starts at the root of the session and covers every built-in tool that edits.
const assertClosed = (deny: readonly string[], files: readonly string[]) =>
  assert.deepEqual(
    deny.filter((rule) => rule.startsWith('Edit')),
    files.map((path) => `Edit(/${path})`),
    'the settings close other files to edits',
  );

Then('the files that the settings of the project close to edits are exactly:', (table: DataTable) => {
  const expected = table.hashes().map((row) => row['files']!);
  const { deny } = SettingsSchema.parse(committed()).permissions;
  assertClosed(deny, expected);
  // A rule in another form, on files that no trial edits, is seen too.
  assert.throws(() => assertClosed([...deny, 'Edit(./src/**)'], expected), /close other files to edits/);
  for (const path of expected) {
    const first = path.replace(/\/\*.*$/, '');
    assert.ok(existsSync(join(ROOT, first)), `${first} is not in the repository`);
  }
});

Then(
  'the settings of the project hold their permissions and the two security plugins, and nothing else',
  () => {
    SettingsSchema.parse(committed());
  },
);

const command = { type: 'command', command: 'node .claude/any.mjs' };
const PROGRAMS: Record<string, Record<string, unknown>> = {
  'a hook': { hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [command] }] } },
  'a status line': { statusLine: command },
  'a helper for keys': { apiKeyHelper: command.command },
  'another plugin': {
    enabledPlugins: { ...(committed()['enabledPlugins'] as object), 'other@claude-plugins-official': true },
  },
};

Then('settings of the project with {} are refused', (program: string) => {
  const added = PROGRAMS[program];
  assert.ok(added, `no program named ${program}`);
  assert.equal(SettingsSchema.safeParse({ ...committed(), ...added }).success, false);
});
