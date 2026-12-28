import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';
import { parse } from 'yaml';
import { z } from 'zod';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/**
 * Frontmatter of the descriptive files Claude Code reads in this repository. Field names follow the
 * subagent reference (code.claude.com/docs/en/sub-agents, "Frontmatter reference": name and description
 * are required; unrecognised fields are silently ignored, so a strict schema catches a misspelt one).
 */
const SubagentSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().min(1),
  tools: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
});
const CommandSchema = z.strictObject({
  description: z.string().min(1),
  'allowed-tools': z.string().min(1).optional(),
  'argument-hint': z.string().optional(),
  model: z.string().optional(),
});
const SkillSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().min(1),
  'argument-hint': z.string().optional(),
  'disable-model-invocation': z.boolean().optional(),
});
const RuleSchema = z.strictObject({
  paths: z.array(z.string().min(1)).min(1),
});
const HookEntrySchema = z.strictObject({
  type: z.literal('command'),
  command: z.string().min(1),
  timeout: z.number().int().positive().max(60),
});
const HookMatcherSchema = z.strictObject({
  matcher: z.string().min(1),
  hooks: z.array(HookEntrySchema).min(1),
});
const HooksSchema = z.strictObject({
  PreToolUse: z.array(HookMatcherSchema).length(1),
  PostToolUse: z.array(HookMatcherSchema).length(1),
});
const DevMcpSchema = z.strictObject({
  mcpServers: z.strictObject({
    'github-readonly': z.strictObject({
      command: z.literal('github-mcp-server'),
      args: z.tuple([z.literal('stdio'), z.literal('--read-only')]),
      env: z.strictObject({
        GITHUB_READ_ONLY: z.literal('1'),
      }),
    }),
  }),
});
const EXPECTED_HOOKS = [
  { event: 'PreToolUse', matcher: 'Bash', script: '.claude/hooks/guard-bash.mjs' },
  { event: 'PostToolUse', matcher: 'Edit|Write', script: '.claude/hooks/format-edited.mjs' },
] as const;
const ANCHORED_HOOK_COMMAND = /^node "\$CLAUDE_PROJECT_DIR\/(\.claude\/hooks(?:\/[^"]+)?)"$/;
const REQUIRED_ALLOW = ['Bash(./aos -- npm run *)', 'Bash(./aos -- npm test)'];
const FORBIDDEN_ALLOW = ['Bash(npm run *)', 'Bash(npm test)', 'Bash(npx cucumber-js *)'];
const BANNED_SKILL_PATTERNS =
  /\b(?:crapper|dryer)\b|\bpush\s+to\s+(?:the\s+)?main\b|\bgit\s+push\b[^\n]*\bmain\b/i;

function frontmatter(text: string): unknown {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null || (match[2] ?? '').trim() === '')
    throw new Error('expected YAML frontmatter and a body');
  return parse(match[1] ?? '');
}

interface Described {
  path: string;
  text: string;
}

Given('the committed file {string}', function (path: string) {
  this.state['described'] = { path, text: readFileSync(join(ROOT, path), 'utf8') } satisfies Described;
});

Then('it has a valid subagent frontmatter and a prompt', function () {
  const described = stored<Described>(this, 'described');
  this.state['subagent'] = SubagentSchema.parse(frontmatter(described.text));
});

Then('its subagent name is the name of the file', function () {
  const agent = stored<z.infer<typeof SubagentSchema>>(this, 'subagent');
  assert.equal(`${agent.name}.md`, basename(stored<Described>(this, 'described').path));
});

Then('it has a valid command frontmatter and a prompt', function () {
  CommandSchema.parse(frontmatter(stored<Described>(this, 'described').text));
});

Then('every subagent it names exists in .claude\\/agents', function () {
  const agents = readdirSync(join(ROOT, '.claude/agents')).filter((f) => f.endsWith('.md'));
  for (const named of stored<Described>(this, 'described').text.match(/[a-z]+-reviewer/g) ?? []) {
    assert.ok(agents.includes(`${named}.md`), `subagent ${named} does not exist`);
  }
});

Then('a text without frontmatter is rejected', function () {
  assert.throws(() => frontmatter('no frontmatter'));
});

Then('a subagent frontmatter without description is rejected', function () {
  assert.throws(() => SubagentSchema.parse(frontmatter('---\nname: x\n---\nbody\n')));
});

Then('a subagent frontmatter with the misspelt field allowed_tools is rejected', function () {
  assert.throws(() =>
    SubagentSchema.parse(frontmatter('---\nname: x\ndescription: d\nallowed_tools: Read\n---\nbody\n')),
  );
});

Then('the committed .claude\\/settings.json is valid JSON with permission rule lists', function () {
  const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as unknown;
  z.object({ permissions: z.object({ allow: z.array(z.string()), deny: z.array(z.string()) }) }).parse(
    settings,
  );
});

/** Project settings: the plugins every session in this repository runs with. */
const PluginsSchema = z.object({ enabledPlugins: z.record(z.string(), z.boolean()) });
const SECURITY_PLUGINS = [
  'security-guidance@claude-plugins-official',
  'claude-security@claude-plugins-official',
];

function assertSecurityPlugins(settings: unknown): void {
  const { enabledPlugins } = PluginsSchema.parse(settings);
  for (const plugin of SECURITY_PLUGINS)
    assert.equal(enabledPlugins[plugin], true, `${plugin} is not enabled`);
}

const committedSettings = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as Record<string, unknown>;

Then('the committed .claude\\/settings.json enables {string}', function (plugin: string) {
  assert.ok(SECURITY_PLUGINS.includes(plugin), `${plugin} is not a security plugin of the guard`);
  assertSecurityPlugins(committedSettings());
});

Then('a .claude\\/settings.json that turns {string} off is rejected', function (plugin: string) {
  const settings = PluginsSchema.parse(committedSettings());
  assert.throws(() =>
    assertSecurityPlugins({ ...settings, enabledPlugins: { ...settings.enabledPlugins, [plugin]: false } }),
  );
});

/**
 * The calls a session of this repository is spared (docs/infrastructure.md, "What a session is spared"): a merge and
 * an edit of a ruleset, which belong to the merge resolver and to the owner, a push to `main` and a bypass, which the
 * ruleset of `main` refuses (`--admin` is an option of `gh pr merge` alone), and the two comparisons with `main` that CLAUDE.md forbids. Friction, not a control: a
 * rule matches the text of a command (code.claude.com/docs/en/permissions, "What a Bash rule doesn't match": a deny
 * rule "isn't a security boundary around the program"). features/integration/session-denials.feature shows what a
 * real Claude Code does with them.
 */
const SESSION_DENIALS = [
  'Bash(git merge-base *)',
  'Bash(gh pr update-branch *)',
  'Bash(gh pr merge *)',
  'Bash(gh * pr merge*)',
  'Bash(gh api */merge -X PUT*)',
  'Bash(gh api */merge --method PUT*)',
  'Bash(gh api -X PUT */merge*)',
  'Bash(gh api --method PUT */merge*)',
  'Bash(gh api *mergePullRequest*)',
  'mcp__github__merge_pull_request',
  'mcp__github__update_pull_request_branch',
  'Bash(git push * main)',
  'Bash(git push * main *)',
  'Bash(git push *:main)',
  'Bash(git push *:main *)',
  'Bash(git push *:refs/heads/main)',
  'Bash(gh api *rulesets* -X P*)',
  'Bash(gh api *rulesets* -X DELETE*)',
  'Bash(gh api *rulesets* --method P*)',
  'Bash(gh api *rulesets* --method DELETE*)',
  'Bash(gh api -X P* *rulesets*)',
  'Bash(gh api -X DELETE *rulesets*)',
  'Bash(gh api --method P* *rulesets*)',
  'Bash(gh api --method DELETE *rulesets*)',
  'Bash(gh api *rulesets* --input*)',
  'Bash(gh api --input* *rulesets*)',
];
const DenialsSchema = z.object({ permissions: z.object({ deny: z.array(z.string()) }) });

function assertSessionDenials(settings: unknown): void {
  const { deny } = DenialsSchema.parse(settings).permissions;
  for (const rule of SESSION_DENIALS) assert.ok(deny.includes(rule), `${rule} is not denied`);
}

Then('the committed .claude\\/settings.json denies every call a session is spared', function () {
  assertSessionDenials(committedSettings());
});

Then('a .claude\\/settings.json without the denial {string} is rejected for it', function (rule: string) {
  assert.ok(SESSION_DENIALS.includes(rule), `${rule} is not one of the session denials`);
  const settings = DenialsSchema.parse(committedSettings());
  const deny = settings.permissions.deny.filter((kept) => kept !== rule);
  assert.notEqual(deny.length, settings.permissions.deny.length, `${rule} is not in the committed file`);
  assert.throws(() => assertSessionDenials({ permissions: { deny } }), { message: `${rule} is not denied` });
});

function assertAllowRules(settings: unknown): void {
  const { allow } = z
    .object({ permissions: z.object({ allow: z.array(z.string()) }) })
    .parse(settings).permissions;
  for (const rule of REQUIRED_ALLOW) assert.ok(allow.includes(rule), `${rule} is not allowed`);
  for (const rule of FORBIDDEN_ALLOW) assert.ok(!allow.includes(rule), `${rule} must not be allowed`);
}

function assertHooks(settings: unknown, root: string): void {
  const { hooks } = z.object({ hooks: HooksSchema }).parse(settings);
  for (const expected of EXPECTED_HOOKS) {
    const matcherEntry = hooks[expected.event][0]!;
    assert.equal(
      matcherEntry.matcher,
      expected.matcher,
      `${expected.event} matcher must be ${expected.matcher}`,
    );
    assert.equal(matcherEntry.hooks.length, 1, `${expected.event} must have one hook`);
    const command = matcherEntry.hooks[0]!.command;
    const match = ANCHORED_HOOK_COMMAND.exec(command);
    assert.ok(match?.[1], `hook command must be anchored to $CLAUDE_PROJECT_DIR: ${command}`);
    const scriptPath = match[1];
    const fullPath = join(root, scriptPath);
    assert.ok(existsSync(fullPath), `hook script is missing: ${scriptPath}`);
    assert.ok(statSync(fullPath).isFile(), `hook script is not a file: ${scriptPath}`);
    assert.equal(scriptPath, expected.script, `${expected.event} must invoke ${expected.script}`);
  }
}

Then('the committed .claude\\/settings.json allows the repository launcher commands', function () {
  assertAllowRules(committedSettings());
});

Then('a .claude\\/settings.json that allows {string} is rejected', function (rule: string) {
  const copy = structuredClone(committedSettings()) as { permissions: { allow: string[] } };
  copy.permissions.allow.push(rule);
  assert.throws(() => assertAllowRules(copy), { message: `${rule} must not be allowed` });
});

Then('the committed .claude\\/settings.json has valid hooks pointing to existing files', function () {
  assertHooks(committedSettings(), ROOT);
});

const HOOK_DEFECTS: Record<string, { mutate: (hooks: Record<string, any>) => void; expected: RegExp }> = {
  'unknown event': {
    mutate: (hooks) => {
      hooks['Stop'] = [];
    },
    expected: /Unrecognized key.*Stop/,
  },
  'missing script': {
    mutate: (hooks) => {
      hooks['PreToolUse'][0].hooks[0].command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/missing.mjs"';
    },
    expected: /hook script is missing: \.claude\/hooks\/missing\.mjs/,
  },
  'directory path': {
    mutate: (hooks) => {
      hooks['PreToolUse'][0].hooks[0].command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks"';
    },
    expected: /hook script is not a file: \.claude\/hooks/,
  },
  'pre-tool points to formatter': {
    mutate: (hooks) => {
      hooks['PreToolUse'][0].hooks[0].command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/format-edited.mjs"';
    },
    expected: /PreToolUse must invoke \.claude\/hooks\/guard-bash\.mjs/,
  },
  'bash guard matcher is Read': {
    mutate: (hooks) => {
      hooks['PreToolUse'][0].matcher = 'Read';
    },
    expected: /PreToolUse matcher must be Bash/,
  },
  'unanchored relative path': {
    mutate: (hooks) => {
      hooks['PreToolUse'][0].hooks[0].command = 'node .claude/hooks/guard-bash.mjs';
    },
    expected: /hook command must be anchored to \$CLAUDE_PROJECT_DIR/,
  },
};

Then('a .claude\\/settings.json hook copy broken with {string} is rejected', function (defect: string) {
  const spec = HOOK_DEFECTS[defect];
  assert.ok(spec, `unknown hook defect: ${defect}`);
  const copy = structuredClone(committedSettings()) as { hooks: Record<string, any> };
  spec.mutate(copy.hooks);
  assert.throws(() => assertHooks(copy, ROOT), spec.expected);
});

function runHookWithStdin(command: string, payload: string, cwd: string, projectDir: string) {
  return withInput(payload, (stdin) =>
    spawnSync('/bin/sh', ['-c', command], {
      cwd,
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
      encoding: 'utf8',
      stdio: [stdin, 'pipe', 'pipe'],
    }),
  );
}

function runGuardBash(payload: string, cwd = ROOT): number | null {
  const settings = committedSettings() as {
    hooks: { PreToolUse: { hooks: { command: string }[] }[] };
  };
  const command = settings.hooks.PreToolUse[0]!.hooks[0]!.command;
  return runHookWithStdin(command, payload, cwd, ROOT).status;
}

When('the guard-bash hook checks the Bash command {string}', function (command: string) {
  this.state['hookExit'] = runGuardBash(JSON.stringify({ tool_input: { command } }));
});

Then('the guard-bash hook exits with code {int}', function (code: number) {
  assert.equal(stored<number | null>(this, 'hookExit'), code);
});

Then('the guard-bash hook handles edge inputs and nested execution via CLAUDE_PROJECT_DIR', function () {
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: '"$LAUNCHER/aos" -- npm test' } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'echo "a; npm test"' } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S "npm test"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S "./aos -- npm test"' } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S "A=x\\ty npm test"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S "A=x\\ny npm test"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S "A=x\\ry npm test"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S 'npm test\\c'" } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S 'npm\\ttest'" } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S 'npm\\ntest'" } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S 'npm\\rtest'" } })), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S 'npm test # comment'" } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: "env -S '# npm test'" } })), 0);
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'env -S \'env -S "npm\\_test"\'' } })),
    2,
  );
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S \'-S "npm\\_test"\'' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S \'-S"npm\\_test"\'' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -S \'-vS"npm\\ntest"\'' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -iS "npm test"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'env -iC . npm test' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'echo "$(npm test)"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'echo "`npm test`"' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'echo `echo \\`npm test\\``' } })), 2);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'echo "`echo \\`npm test\\``"' } })), 2);
  assert.equal(
    runGuardBash(
      JSON.stringify({ tool_input: { command: 'echo `echo \\`echo \\\\\\`npm test\\\\\\`\\``' } }),
    ),
    2,
  );
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'echo "`echo \\"a; npm test\\"`"' } })),
    0,
  );
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'echo "`echo \\"a; b\\" && npm test`"' } })),
    2,
  );
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'echo "$(echo `echo \\`pwd\\`` && npm test)"' } })),
    2,
  );
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'echo "$(echo $(pwd) && npm test)"' } })),
    2,
  );
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: 'echo "$(echo `pwd` && npm test)"' } })),
    2,
  );
  let nestedEnv = 'npm test';
  for (let depth = 0; depth < 9; depth += 1) {
    nestedEnv = `env -S ${JSON.stringify(nestedEnv)}`;
  }
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: nestedEnv } })), 2);
  assert.equal(runGuardBash('{not-json'), 0);
  assert.equal(runGuardBash(''), 0);
  assert.equal(runGuardBash(JSON.stringify({ tool_input: { command: 'npm test' } }), join(ROOT, 'docs')), 2);
  assert.equal(
    runGuardBash(JSON.stringify({ tool_input: { command: './aos -- npm test' } }), join(ROOT, 'docs')),
    0,
  );
});

Then(
  'the format-edited hook respects hard links, symlinks, protected paths, and nested directories',
  function () {
    const temp = mkdtempSync(join(tmpdir(), 'aos-fmt-hook-'));
    try {
      const repo = join(temp, 'my repo');
      const nested = join(repo, 'sub dir');
      const hookDir = join(repo, '.claude', 'hooks');
      const binDir = join(repo, 'node_modules', '.bin');
      mkdirSync(nested, { recursive: true });
      mkdirSync(hookDir, { recursive: true });
      mkdirSync(binDir, { recursive: true });
      copyFileSync(join(ROOT, '.claude/hooks/format-edited.mjs'), join(hookDir, 'format-edited.mjs'));

      const logFile = join(temp, 'formatted.log');
      const fakePrettier = join(binDir, 'prettier');
      writeFileSync(
        fakePrettier,
        `#!/bin/sh\nfor arg in "$@"; do last="$arg"; done\nprintf '%s\\n' "$last" >> "${logFile}"\n`,
      );
      chmodSync(fakePrettier, 0o755);

      const settings = committedSettings() as {
        hooks: { PostToolUse: { hooks: { command: string }[] }[] };
      };
      const hookCommand = settings.hooks.PostToolUse[0]!.hooks[0]!.command;
      const runFmt = (filePath: string) => {
        const result = runHookWithStdin(
          hookCommand,
          JSON.stringify({ tool_input: { file_path: filePath } }),
          nested,
          repo,
        );
        assert.equal(result.status, 0, result.stderr);
      };

      const normal = join(nested, 'hello world.json');
      writeFileSync(normal, '{"a":1}\n');
      const outside = join(temp, 'outside.json');
      writeFileSync(outside, '{"external":true}\n');
      const hardlink = join(repo, 'linked.json');
      linkSync(outside, hardlink);
      const symlink = join(repo, 'sym.json');
      symlinkSync(outside, symlink);

      const protectedPaths = [
        'docs/design/journal/456.md',
        'docs/design/journal.md',
        'docs/communication/deck/example.json',
        '.stryker-tmp/sandbox/a.json',
        'reflection/errors.json',
        'tools/watch/watch.json',
        'steps/demo/record.json',
        '.claude/skills/ub-mode/SKILL.md',
      ];
      for (const rel of protectedPaths) {
        const full = join(repo, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, 'unchanged\n');
      }

      runFmt(normal);
      runFmt(hardlink);
      runFmt(symlink);
      for (const rel of protectedPaths) runFmt(join(repo, rel));

      const recorded = existsSync(logFile)
        ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean)
        : [];
      assert.equal(recorded.length, 1, `expected only normal file formatted, got: ${recorded.join(', ')}`);
      assert.ok(recorded[0]!.endsWith('hello world.json'));
      assert.equal(readFileSync(outside, 'utf8'), '{"external":true}\n');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
);

Then('it has a valid skill frontmatter and a prompt', function () {
  const described = stored<Described>(this, 'described');
  this.state['skill'] = SkillSchema.parse(frontmatter(described.text));
});

Then('its skill name matches its parent folder', function () {
  const skill = stored<z.infer<typeof SkillSchema>>(this, 'skill');
  assert.equal(skill.name, basename(dirname(stored<Described>(this, 'described').path)));
});

Then('the skill contains no reference to rejected tools or pushing to main', function () {
  const described = stored<Described>(this, 'described');
  assert.ok(!BANNED_SKILL_PATTERNS.test(described.text), `banned guidance found in ${described.path}`);
});

Then('a skill frontmatter without description is rejected', function () {
  assert.throws(() => SkillSchema.parse(frontmatter('---\nname: x\n---\nbody\n')));
});

Then('a skill that mentions crapper, dryer, or pushing to main is rejected', function () {
  for (const text of [
    'Use the crapper tool',
    'Use the dryer tool',
    'Push to main',
    'Push to the main line at the end.',
    'git push origin main',
  ]) {
    assert.ok(BANNED_SKILL_PATTERNS.test(text), `expected banned pattern to match: ${text}`);
  }
});

Then('it has a valid rule frontmatter with non-empty paths and a prompt', function () {
  RuleSchema.parse(frontmatter(stored<Described>(this, 'described').text));
});

Then('a rule frontmatter without paths is rejected', function () {
  assert.throws(() => RuleSchema.parse(frontmatter('---\npaths: []\n---\nbody\n')));
  assert.throws(() => RuleSchema.parse(frontmatter('---\n---\nbody\n')));
});

function assertDevMcp(raw: unknown): void {
  const text = JSON.stringify(raw);
  assert.ok(!/(?:ghp_|github_pat_)/i.test(text), 'must not contain a hardcoded GitHub token');
  const base = z
    .strictObject({
      mcpServers: z.strictObject({
        'github-readonly': z.strictObject({
          command: z.literal('github-mcp-server'),
          args: z.array(z.string().min(1)),
          env: z.strictObject({
            GITHUB_READ_ONLY: z.literal('1'),
          }),
        }),
      }),
    })
    .parse(raw);
  const args = base.mcpServers['github-readonly'].args;
  assert.equal(args[0], 'stdio', 'must start with stdio subcommand');
  assert.ok(args.includes('--read-only'), 'must pass --read-only');
  DevMcpSchema.parse(raw);
}

const committedDevMcp = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, 'docs/examples/dev-mcp.json'), 'utf8')) as Record<string, unknown>;

Then('the committed docs\\/examples\\/dev-mcp.json is a valid read-only GitHub MCP config', function () {
  assertDevMcp(committedDevMcp());
});

const DEV_MCP_DEFECTS: Record<string, { mutate: (cfg: Record<string, any>) => void; expected: RegExp }> = {
  'gh mcp': {
    mutate: (cfg) => {
      cfg['mcpServers']['github-readonly'] = { command: 'gh', args: ['mcp'], env: { GITHUB_READ_ONLY: '1' } };
    },
    expected: /expected \\"github-mcp-server\\"/,
  },
  'missing stdio subcommand': {
    mutate: (cfg) => {
      cfg['mcpServers']['github-readonly'].args = ['--read-only'];
    },
    expected: /must start with stdio subcommand/,
  },
  'missing read-only arg': {
    mutate: (cfg) => {
      cfg['mcpServers']['github-readonly'].args = ['stdio'];
    },
    expected: /must pass --read-only/,
  },
  'missing read-only env': {
    mutate: (cfg) => {
      cfg['mcpServers']['github-readonly'].env = {};
    },
    expected: /GITHUB_READ_ONLY/,
  },
  'hardcoded token': {
    mutate: (cfg) => {
      cfg['mcpServers']['github-readonly'].env['GITHUB_PERSONAL_ACCESS_TOKEN'] = 'ghp_example123';
    },
    expected: /must not contain a hardcoded GitHub token/,
  },
};

Then('a copy of docs\\/examples\\/dev-mcp.json broken with {string} is rejected', function (defect: string) {
  const spec = DEV_MCP_DEFECTS[defect];
  assert.ok(spec, `unknown dev-mcp defect: ${defect}`);
  const copy = structuredClone(committedDevMcp());
  spec.mutate(copy);
  assert.throws(() => assertDevMcp(copy), spec.expected);
});
