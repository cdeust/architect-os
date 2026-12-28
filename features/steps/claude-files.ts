import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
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
  PreToolUse: z.array(HookMatcherSchema).min(1),
  PostToolUse: z.array(HookMatcherSchema).min(1),
});
const REQUIRED_ALLOW = ['Bash(./aos -- npm run *)', 'Bash(./aos -- npm test)'];
const FORBIDDEN_ALLOW = ['Bash(npx cucumber-js *)'];
const BANNED_SKILL_PATTERNS = /\b(?:crapper|dryer)\b|push to the main line/i;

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

const committedSettings = (): unknown =>
  JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as unknown;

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
  for (const entry of [...hooks.PreToolUse, ...hooks.PostToolUse]) {
    for (const hook of entry.hooks) {
      const match = /^node\s+(\S+)$/.exec(hook.command);
      assert.ok(match?.[1], `hook command must invoke a node script: ${hook.command}`);
      assert.ok(existsSync(join(root, match[1])), `hook script is missing: ${match[1]}`);
    }
  }
}

Then('the committed .claude\\/settings.json allows the repository launcher commands', function () {
  assertAllowRules(committedSettings());
});

Then('a .claude\\/settings.json that allows {string} is rejected', function (rule: string) {
  assert.throws(() => assertAllowRules({ permissions: { allow: [...REQUIRED_ALLOW, rule] } }), {
    message: `${rule} must not be allowed`,
  });
});

Then('the committed .claude\\/settings.json has valid hooks pointing to existing files', function () {
  assertHooks(committedSettings(), ROOT);
});

Then('a .claude\\/settings.json hook with an unknown event or missing script is rejected', function () {
  assert.throws(() => assertHooks({ hooks: { PreToolUse: [], PostToolUse: [], Stop: [] } }, ROOT));
  assert.throws(() =>
    assertHooks(
      {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash',
              hooks: [{ type: 'command', command: 'node .claude/hooks/missing.mjs', timeout: 10 }],
            },
          ],
          PostToolUse: [
            {
              matcher: 'Edit',
              hooks: [{ type: 'command', command: 'node .claude/hooks/missing.mjs', timeout: 10 }],
            },
          ],
        },
      },
      ROOT,
    ),
  );
});

When('the guard-bash hook checks the Bash command {string}', function (command: string) {
  const result = spawnSync(process.execPath, [join(ROOT, '.claude/hooks/guard-bash.mjs')], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
  this.state['hookExit'] = result.status;
});

Then('the guard-bash hook exits with code {int}', function (code: number) {
  assert.equal(stored<number | null>(this, 'hookExit'), code);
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
  for (const text of ['Use the crapper tool', 'Use the dryer tool', 'Push to the main line at the end.']) {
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
