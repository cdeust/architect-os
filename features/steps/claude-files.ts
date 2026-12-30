import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { Given, ROOT, Then, stored } from './helpers.js';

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
// Whole commands. `npm run *` would also allow `npm run --prefix <another folder> <script>`. What follows `test:files --`
// reaches the script and not npm, and the script refuses what is not a feature of this repository.
const ALLOWED = [
  'Bash(./aos -- npm run typecheck)',
  'Bash(./aos -- npm run lint)',
  'Bash(./aos -- npm run format)',
  'Bash(./aos -- npm run arch)',
  'Bash(./aos -- npm run check)',
  'Bash(./aos -- npm run gate)',
  'Bash(./aos -- npm run test:files -- *)',
  'Bash(./aos -- npm test)',
];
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

// A review agent reads a change it does not trust: with a shell, it could be led to run it with the developer's rights.
Then('it can read and search, and run nothing', function () {
  assert.equal(stored<z.infer<typeof SubagentSchema>>(this, 'subagent').tools, 'Glob, Grep, Read');
});

Then('it has a valid command frontmatter and a prompt', function () {
  CommandSchema.parse(frontmatter(stored<Described>(this, 'described').text));
});

function assertReviewers(command: string): void {
  const agents = readdirSync(join(ROOT, '.claude/agents')).filter((f) => f.endsWith('.md'));
  const named = [...new Set(command.match(/[a-z]+-reviewer/g))].map((name) => `${name}.md`);
  assert.deepEqual(named.sort(), agents.sort(), 'the command does not name the reviewers of .claude/agents');
}

Then('it names each reviewer of .claude\\/agents and no other', function () {
  assertReviewers(stored<Described>(this, 'described').text);
});

Then('a copy that names no {word} is rejected', function (reviewer: string) {
  const { text } = stored<Described>(this, 'described');
  assert.throws(() => assertReviewers(text.replaceAll(reviewer, 'x')), /does not name the reviewers/);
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
  // The whole list: a wider rule, such as `Bash(*)`, would allow what no name of a forbidden command shows.
  assert.deepEqual(allow, ALLOWED, 'the settings allow other commands without asking');
}

Then(
  'the committed .claude\\/settings.json allows the repository launcher commands and no other',
  function () {
    assertAllowRules(committedSettings());
  },
);

Then('a .claude\\/settings.json that allows {string} is rejected', function (rule: string) {
  const copy = structuredClone(committedSettings()) as { permissions: { allow: string[] } };
  copy.permissions.allow.push(rule);
  assert.throws(() => assertAllowRules(copy), /the settings allow other commands without asking/);
});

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
  assert.throws(() => RuleSchema.parse(frontmatter('---\ndescription: d\n---\nbody\n')), /paths/);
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
