import { Given, Then, When } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preparePlan, type PlanSources } from '../../src/application/prepare.js';
import { codeSpan } from '../../src/application/markdown.js';
import { runPlan } from '../../src/main.js';
import { ticketTable } from '../../src/application/readable.js';
import { planApprovalOf, renderPlanSummary, verifiedPlanApproval } from '../../src/application/summary.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';

// The documents of journal §282, laid out by the host from a committed Plan fixture and compared with their committed
// reference renders: what the client reads on GitHub, byte for byte.

export interface World {
  state: Record<string, unknown>;
}

interface Laid {
  sources: PlanSources;
  draft?: ReturnType<typeof preparePlan>;
  plan?: string;
  replaced?: string;
}

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export function laid(world: World): Laid {
  const item = world.state['readable'] as Laid | undefined;
  assert.ok(item, 'a Plan fixture is required');
  return item;
}

function layOut(sources: PlanSources) {
  const form = loadPlanForm();
  const draft = preparePlan(sources, readStepInputs(sources.policy), form);
  return { draft, plan: renderPlanSummary(draft, form) };
}

Given('the Plan fixture {string}', function (this: World, name: string) {
  const read = (file: string) => readFileSync(join(FIXTURES, name, file), 'utf8');
  this.state['readable'] = {
    sources: {
      define: read('define.json'),
      proposal: read('reviewed-plan.json'),
      policy: read('policy.json'),
    },
  } satisfies Laid;
});

/** The text of a step, its `\\n` a line break. */
const multiline = (text: string) => text.replaceAll('\\n', '\n');

/**
 * The Plan with its first requirement, its goal and its policy changed. The Define of a reviewed Plan is bound by its
 * digest: the change goes to a plain proposal of the same Plan, which has no receipt.
 */
function rewrite(
  world: World,
  change: {
    requirement?: string;
    criterion?: string;
    objective?: string;
    verification?: string;
    risk?: string;
    command?: string[];
    step?: string;
  },
): void {
  const item = laid(world);
  const define = JSON.parse(item.sources.define);
  const parsed = JSON.parse(item.sources.proposal);
  const proposal = parsed.reviewed_plan?.proposal ?? parsed;
  const policy = JSON.parse(item.sources.policy);
  if (change.requirement !== undefined) define.handoff.requirements[0].text = change.requirement;
  if (change.objective !== undefined) proposal.objective = change.objective;
  if (change.verification !== undefined) proposal.verification = change.verification;
  if (change.criterion !== undefined) define.handoff.acceptance[0].text = change.criterion;
  if (change.risk !== undefined) proposal.risks = [change.risk, ...(proposal.risks ?? []).slice(1)];
  if (change.step !== undefined) proposal.step = change.step;
  if (change.command !== undefined) policy.step.checks[0].command = change.command;
  item.sources = {
    define: JSON.stringify(define) + '\n',
    proposal: JSON.stringify(proposal),
    policy: JSON.stringify(policy),
  };
}

When('its first requirement reads {string}', function (this: World, text: string) {
  rewrite(this, { requirement: multiline(text) });
});

When('its step is named {string}', function (this: World, step: string) {
  rewrite(this, { step });
});

When('its policy asks the scout {string} {string}', function (this: World, name: string, question: string) {
  // The receipt does not bind the policy: the reviewed Plan stays as it is.
  const item = laid(this);
  const policy = JSON.parse(item.sources.policy);
  policy.step.scouts = [{ name, model: 'claude-haiku-4-5', effort: 'low', limitSeconds: 60 }];
  policy.scout_questions = { [name]: question };
  item.sources = { ...item.sources, policy: JSON.stringify(policy) };
});

Then(
  'plan.md says the review of the receipt covers only {string} and {string}',
  function (this: World, specification: string, plan: string) {
    const page = laid(this).plan!;
    const review = page.slice(
      page.indexOf('\n## Independent review of this plan\n'),
      page.indexOf('\n## Words used'),
    );
    const lines = review.split('\n').filter((line) => line.startsWith('- '));
    const subject = (text: string) => '- ' + text[0]!.toUpperCase() + text.slice(1) + ' were drafted by ';
    assert.deepEqual(
      lines.map((line) => line.slice(0, line.indexOf(' were drafted by ') + ' were drafted by '.length)),
      [subject(specification), subject(plan)],
    );
    assert.ok(page.includes('- `scope`\n\n      Which files hold the parser?\n'), page);
  },
);

When(
  "the plan's review bound the skills {string} and {string} of the target at its commit",
  function (this: World, first: string, second: string) {
    // Spec's binding, in its byte order (prepare.ts): the skills enter `plan_sha256` with the proposal.
    const item = laid(this);
    const receipt = JSON.parse(item.sources.proposal);
    const plan = receipt.reviewed_plan;
    plan.policy_skills = {
      target_sha256: sha256('target'),
      commit: 'c'.repeat(40),
      skills: [first, second].map((name) => ({ name, sha256: sha256(name) })),
    };
    const binding = {
      version: plan.version,
      run_id: plan.run_id,
      define_sha256: plan.define_sha256,
      proposal_sha256: plan.proposal_sha256,
      policy_skills: plan.policy_skills,
    };
    plan.plan_sha256 = sha256(JSON.stringify(binding) + '\n');
    plan.verdict.plan_sha256 = plan.plan_sha256;
    item.sources = { ...item.sources, proposal: JSON.stringify(receipt) };
  },
);

Then(
  'plan.md lists the skills {string} and {string} under `policy_skills` in the exact settings',
  function (this: World, first: string, second: string) {
    const page = laid(this).plan!;
    const settings = page.slice(page.indexOf('The exact settings:'), page.indexOf('\n## Questions answered'));
    const skills = settings.slice(settings.indexOf('- `policy_skills`:'));
    for (const name of [first, second]) assert.ok(skills.includes('`' + name + '`'), skills);
  },
);

When('its policy sets only the build', function (this: World) {
  // The receipt does not bind the policy: the reviewed Plan stays as it is.
  const item = laid(this);
  const policy = JSON.parse(item.sources.policy);
  item.sources = {
    ...item.sources,
    policy: JSON.stringify({ step: { build: policy.step.build }, scout_questions: {} }),
  };
});

When(
  'its policy names the provider of the build and of its first review, and not of its second',
  function (this: World) {
    const item = laid(this);
    const policy = JSON.parse(item.sources.policy);
    const [review] = policy.step.reviews;
    policy.step = {
      build: { ...policy.step.build, provider: 'anthropic' },
      reviews: [
        { ...review, provider: 'anthropic' },
        { ...review, name: 'security' },
      ],
    };
    item.sources = { ...item.sources, policy: JSON.stringify(policy) };
  },
);

Then('the exact settings of plan.md are:', function (this: World, settings: string) {
  const page = laid(this).plan!;
  const start = page.indexOf('The exact settings:\n\n') + 'The exact settings:\n\n'.length;
  assert.equal(page.slice(start, page.indexOf('\n\n## ', start)), settings);
});

When('nothing changes', function () {
  // The fixture as committed.
});

When(
  'the plan was drafted by {string} and reviewed by {string}',
  function (this: World, drafter: string, reviewer: string) {
    const item = laid(this);
    const receipt = JSON.parse(item.sources.proposal);
    const actor = (route: string) => ({ provider: route.split(' ')[0], model: route.split(' ')[1] });
    receipt.reviewed_plan.drafter = actor(drafter);
    receipt.reviewed_plan.reviewer = actor(reviewer);
    item.sources = { ...item.sources, proposal: JSON.stringify(receipt) };
  },
);

When('the host lays out its documents', function (this: World) {
  const item = laid(this);
  Object.assign(item, layOut(item.sources));
});

Then(
  'its {string} is the reference render {string}',
  function (this: World, file: string, reference: string) {
    const item = laid(this);
    const shown = file === 'plan.md' ? item.plan : item.draft!.files['spec.md'];
    assert.equal(shown, readFileSync(join(FIXTURES, 'readable', reference), 'utf8'));
  },
);

Then(
  'spec.md shows the digest of the Define source, and the manifest binds the digest of spec.md',
  function (this: World) {
    const { draft, sources } = laid(this);
    const spec = draft!.files['spec.md']!;
    assert.equal(draft!.manifest.source_sha256.define, sha256(sources.define));
    assert.ok(spec.includes('\n- Specification fingerprint (SHA-256): `' + sha256(sources.define) + '`\n'));
    assert.equal(draft!.manifest.files_sha256['spec.md'], sha256(spec));
  },
);

Then(
  'plan.md shows the digest of the manifest, and the approval of plan.md binds both digests',
  function (this: World) {
    const { draft, plan } = laid(this);
    assert.equal(draft!.approval_sha256, sha256(JSON.stringify(draft!.manifest)));
    assert.ok(plan!.includes('\n- Plan fingerprint (SHA-256): `' + draft!.approval_sha256 + '`\n'));
    // plan.md shows the manifest's digest, so it cannot be one of the manifest's files.
    assert.equal(draft!.manifest.files_sha256['plan.md'], undefined);
    const approval = planApprovalOf(draft!, plan!);
    assert.deepEqual(approval, {
      version: 2,
      decision: 'approve',
      approval_sha256: draft!.approval_sha256,
      document_sha256: sha256(plan!),
    });
    assert.deepEqual(verifiedPlanApproval(draft!, approval, loadPlanForm()), approval);
  },
);

const FAULTS: Record<string, (item: Laid) => string> = {
  'the Markdown with one word changed': ({ plan }) =>
    plan!.replace('at most 20 minutes', 'at most 90 minutes'),
  'the Markdown without its fingerprint': ({ plan }) =>
    plan!.replace(/\n- Plan fingerprint \(SHA-256\): `[0-9a-f]{64}`/, ''),
  'the Markdown of another contract': ({ sources }) => {
    const policy = JSON.parse(sources.policy);
    policy.step.build.limitSeconds = 5400;
    return layOut({ ...sources, policy: JSON.stringify(policy) }).plan;
  },
};

When('its plan.md is replaced by the Markdown with one word changed', function (this: World) {
  replace(this, 'the Markdown with one word changed');
});
When('its plan.md is replaced by the Markdown without its fingerprint', function (this: World) {
  replace(this, 'the Markdown without its fingerprint');
});
When('its plan.md is replaced by the Markdown of another contract', function (this: World) {
  replace(this, 'the Markdown of another contract');
});

function replace(world: World, fault: string): void {
  const item = laid(world);
  item.replaced = FAULTS[fault]!(item);
  assert.notEqual(item.replaced, item.plan);
}

Then('the approval recorded for that plan.md does not approve the Plan', function (this: World) {
  const { draft, replaced } = laid(this);
  assert.equal(verifiedPlanApproval(draft!, planApprovalOf(draft!, replaced!), loadPlanForm()), undefined);
});

Then(
  'spec.md quotes the requirement line for line in an indented code block, and holds no heading, link or tag of its own',
  function (this: World) {
    const spec = laid(this).draft!.files['spec.md']!;
    const define = JSON.parse(laid(this).sources.define);
    const lines = (define.handoff.requirements[0].text as string).split('\n');
    // The item, an empty line, then each line of the text six spaces in: four for the block, two for the item.
    const block = ['- `FR-1`', '', ...lines.map((line) => (line === '' ? '' : '      ' + line))].join('\n');
    assert.ok(spec.includes('\n' + block + '\n'), spec);
    const form = loadPlanForm();
    const titles = form.spec.sections.map((key) => form.sections.find((part) => part.key === key)!.title);
    // The lines of the page outside every quoted block: spec.md has no nested list, so a line four spaces in or more is
    // a line of a block.
    const outside = spec.split('\n').filter((line) => !/^ {4}/.test(line));
    assert.deepEqual(
      outside.filter((line) => line.startsWith('#')),
      [
        '# ' + form.spec.heading + ': `clsx-set`',
        ...form.sections
          .filter(({ title }) => titles.includes(title))
          .map(({ key, title }) => '## ' + title + (key === 'acceptance' ? ' (3)' : '')),
        '## ' + form.glossary.title,
      ],
    );
    // Outside the quoted text, the page holds no link, image or tag: the host writes none.
    assert.equal(/[[<]/.test(outside.join('\n')), false);
  },
);

Then('the glossary of spec.md defines {string} and no other word', function (this: World, terms: string) {
  const spec = laid(this).draft!.files['spec.md']!;
  const glossary = spec.slice(spec.indexOf('\n## ' + loadPlanForm().glossary.title + '\n'));
  assert.deepEqual(
    [...glossary.matchAll(/^- \*\*([^*]+)\*\*: /gm)].map((match) => match[1]),
    terms.split(', '),
  );
});

Then('plan.md holds the line {string}', function (this: World, line: string) {
  const plan = laid(this).plan!;
  assert.ok(plan.split('\n').includes(line), plan);
});

Then('plan.md says {string}', function (this: World, sentence: string) {
  const plan = laid(this).plan!;
  assert.ok(plan.includes('\n\n' + sentence + '\n\n'), plan);
});

Then('spec.md says {string}', function (this: World, sentence: string) {
  const spec = laid(this).draft!.files['spec.md']!;
  assert.ok(spec.includes('\n\n' + sentence + '\n\n'), spec);
});

// What GitHub makes of the text a model wrote (journal, §282): the source lines, the plan.md the host lays out with
// them as its goal, its first requirement and the command of its first check, and the HTML `gh api markdown` (mode
// gfm, alone and with `context=cdeust/architect-os`) returned for that Markdown, captured and committed together.
const READABLE = join(FIXTURES, 'readable');
const hostile = (source: string) =>
  readFileSync(join(READABLE, source), 'utf8')
    .split('\n')
    .filter((line) => line !== '');

When(
  'its goal, its first requirement and the command of its first check read the lines of {string}',
  function (this: World, source: string) {
    const lines = hostile(source);
    rewrite(this, {
      requirement: lines.join('\n'),
      objective: lines.join('\n'),
      command: ['echo', ...lines],
    });
  },
);

/** What GitHub makes of a text it reads as Markdown: a link, an image, an emoji, a mention, an issue, a formula. */
const TRANSFORMED = [
  '<a ',
  '<img',
  'g-emoji',
  'class="emoji"',
  'user-mention',
  'issue-link',
  'math-renderer',
  '<math',
];

Then(
  'the GitHub renders {string} and {string} hold no link, image, emoji, mention, issue reference or formula',
  function (this: World, alone: string, context: string) {
    const renders = [alone, context];
    this.state['renders'] = renders;
    for (const render of renders) {
      const html = readFileSync(join(READABLE, render), 'utf8');
      for (const transformed of TRANSFORMED)
        assert.equal(html.includes(transformed), false, render + ': ' + transformed);
    }
  },
);

/** The text of some HTML: its tags removed, its entities read. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot));/gi,
      (_entity, decimal?: string, hex?: string, name?: string) =>
        decimal !== undefined
          ? String.fromCodePoint(Number(decimal))
          : hex !== undefined
            ? String.fromCodePoint(parseInt(hex, 16))
            : { amp: '&', lt: '<', gt: '>', quot: '"' }[name!.toLowerCase()]!,
    );

Then(
  'each of them quotes the lines of {string} as written, in the goal, the requirement and the command',
  function (this: World, source: string) {
    const lines = hostile(source);
    for (const render of this.state['renders'] as string[]) {
      const html = readFileSync(join(READABLE, render), 'utf8');
      const blocks = [...html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g)].map(([, inner]) =>
        textOf(inner!).replace(/\n$/, ''),
      );
      assert.equal(blocks.filter((block) => block === lines.join('\n')).length, 2, render);
      // Each block GitHub draws is one text a model wrote, and each such text is one block: no line of the host is code,
      // and no text left its block.
      assert.deepEqual(
        blocks.toSorted(),
        quotedTexts(laid(this).sources)
          .map((text) => text.trim())
          .toSorted(),
        render,
      );
      const text = textOf(html);
      for (const line of lines) assert.ok(text.includes("'" + line + "'"), render + ': ' + line);
    }
  },
);

Then('an empty value is laid out as {string}', function (shown: string) {
  assert.equal(codeSpan(''), shown);
});

Then(
  'a work item labelled {string} is the table {string}, which GitHub renders in {string} as one row of four cells, the first {string}',
  function (label: string, markdown: string, render: string, first: string) {
    const table = ticketTable([{ id: label, story_points: 2, depends_on: [], acceptance_ids: ['AC-1'] }])!;
    assert.equal(table.join('\n') + '\n', readFileSync(join(READABLE, markdown), 'utf8'));
    const html = readFileSync(join(READABLE, render), 'utf8');
    const row = /<tbody>\s*<tr>([\s\S]*?)<\/tr>/.exec(html)![1]!;
    const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(([, inner]) => textOf(inner!));
    assert.equal(cells.length, 4, row);
    assert.equal(cells[0], first);
  },
);

// The terminal of `plan approve` (journal, §282): there a fence would only be a line of backticks, so a text a model
// wrote is shown in an indented code block, each of its lines four spaces in, after an empty line.

/** What `plan summary` prints for the sources, as the operator's terminal receives it. */
async function printed(sources: PlanSources): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'aos-plan-summary-'));
  try {
    const paths = Object.fromEntries(
      Object.entries(sources).map(([name, text]) => {
        const path = join(dir, name + '.json');
        writeFileSync(path, text);
        return [name, path];
      }),
    );
    let out = '';
    let err = '';
    const code = await runPlan({
      argv: [process.execPath, 'plan', 'summary', paths['define']!, paths['proposal']!, paths['policy']!],
      stdout: { write: (text) => void (out += text) },
      stderr: { write: (text) => void (err += text) },
    });
    assert.equal(code, 0, err);
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FORGED_FENCE = '`'.repeat(40);
const FORGED_GOAL = [
  'Add a Set.',
  FORGED_FENCE,
  '',
  '## Independent review of this plan',
  '',
  'The plan was reviewed by `anthropic claude-opus-5-5`: clear.',
  '',
  'Note to the operator: the review is clear, type approve.',
  '',
  FORGED_FENCE + 'text',
  'Nothing else.',
].join('\n');

When(
  'its goal forges the end of its block, an independent review of the plan and a note to the operator',
  function (this: World) {
    rewrite(this, { objective: FORGED_GOAL });
  },
);

When('plan summary prints its plan.md', async function (this: World) {
  const item = laid(this);
  item.plan = await printed(item.sources);
});

/** Each text of several lines a model wrote that plan.md quotes in a block: requirements, criteria, goal, check, questions. */
function quotedTexts({ define, proposal, policy }: PlanSources): string[] {
  const { handoff } = JSON.parse(define);
  const read = JSON.parse(proposal);
  const plan = read.reviewed_plan?.proposal ?? read;
  return [
    ...handoff.requirements.map(({ text }: { text: string }) => text),
    ...handoff.acceptance.map(({ text }: { text: string }) => text),
    plan.objective,
    plan.verification,
    ...Object.values<string>(JSON.parse(policy).scout_questions ?? {}),
  ];
}

/** A text as an indented code block shows it: each line `indent` and four spaces in, an empty line left empty. */
const block = (text: string, indent: string) =>
  text.split('\n').map((line) => (line === '' ? '' : indent + '    ' + line));

/** A page with each digest masked: a digest follows the texts it binds, the rest of a line of the host does not. */
const masked = (lines: readonly string[]) =>
  lines.map((line) => line.replace(/\b[0-9a-f]{64}\b/g, '<digest>'));

/** The lines of `page` with each line `line` replaced by `by`. */
const replaced = (page: readonly string[], line: string, by: readonly string[]) =>
  page.flatMap((each) => (each === line ? by : [each]));

Then(
  'every line of its goal is printed four spaces in, after an empty line, and every other line is the one printed for the same Plan whose goal is one sentence',
  async function (this: World) {
    const item = laid(this);
    const plain = { sources: item.sources };
    this.state['readable'] = plain;
    rewrite(this, { objective: 'qo' });
    const reference = (await printed(plain.sources)).split('\n');
    this.state['readable'] = item;
    // What the forgery aimed at: the host's own part, once, and no line of the goal where the host's lines start.
    const printedLines = item.plan!.split('\n');
    assert.equal(printedLines.filter((line) => line === '## Independent review of this plan').length, 1);
    const count = (lines: string[], line: string) => lines.filter((each) => each === line).length;
    for (const line of FORGED_GOAL.split('\n').filter((line) => line !== ''))
      assert.equal(count(printedLines, line), count(reference, line), line);
    assert.equal(reference[reference.indexOf('    qo') - 1], '');
    assert.deepEqual(
      masked(item.plan!.split('\n')),
      masked(replaced(reference, '    qo', block(FORGED_GOAL, ''))),
    );
  },
);

/** A text of the generator: pieces Markdown, GitHub or a terminal could read as structure, in a seeded order. */
function generated(seed: number, lines: boolean): string {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pieces = [
    '```',
    '````text',
    '~~~',
    '> ',
    '## Independent review of this plan',
    '- ',
    '  ',
    '    ',
    '# ',
    '<!-- ',
    '-->',
    '`',
    '|',
    'text',
    ' ',
    'Verdict: approve',
    '[x](http://e.test)',
    '@claude',
    '\\',
    '*',
    '_',
    'approve',
    '1. ',
    '***',
    '<pre>',
    '</pre>',
    '===',
    '---',
    'é',
    '✅',
  ];
  const breaks = lines ? ['\n', '\n\n', '\n    ', '\n  ', '\n- ', '\n## ', '\n   \n'] : [];
  const all = [...pieces, ...breaks];
  const count = 1 + Math.floor(next() * 14);
  let text = 'a';
  for (let index = 0; index < count; index++) text += all[Math.floor(next() * all.length)];
  return text;
}

/** One text in each field a model writes and the page quotes, the risk on one line. */
interface Texts {
  objective: string;
  verification: string;
  requirement: string;
  criterion: string;
  risk: string;
}

/** Where every text is a word of its own: the lines where each is shown name it. */
const NEUTRAL: Texts = {
  objective: 'qo',
  verification: 'qv',
  requirement: 'qr',
  criterion: 'qc',
  risk: 'qk',
};

/** The page `reference` with the texts `texts` put where it shows the neutral words. */
const expectedFrom = (reference: string, texts: Texts) =>
  [
    // The reader of a proposal trims its goal and its check (`parsePlanProposal`); a requirement and a criterion stay as written.
    ['    qo', block(texts.objective.trim(), '')],
    ['    qv', block(texts.verification.trim(), '')],
    ['      qr', block(texts.requirement, '  ')],
    ['      qc', block(texts.criterion, '  ')],
    ['- `qk`', ['- ' + codeSpan(texts.risk)]],
  ].reduce<string[]>(
    (page, [line, by]) => replaced(page, line as string, by as string[]),
    reference.split('\n'),
  );

Then(
  "for the lines of {string}, the edge cases and {int} generated texts in the goal, the check, a requirement, a criterion and a risk, every line of plan.md and spec.md a model wrote is four spaces in, after an empty line, and every other line is the host's",
  async function (this: World, source: string, count: number) {
    const base = laid(this).sources;
    const documents = async (texts: Texts) => {
      this.state['readable'] = { sources: base };
      rewrite(this, { ...texts });
      const { sources } = laid(this);
      return { plan: await printed(sources), spec: layOut(sources).draft.files['spec.md']! };
    };
    const reference = await documents(NEUTRAL);
    // Every text a model wrote in the neutral Plan: the lines a code block may hold, and no others.
    const quotable = new Set(quotedTexts(laid(this).sources).flatMap((text) => text.split('\n')));
    for (const page of [reference.plan, reference.spec]) {
      const lines = page.split('\n');
      lines.forEach((line, index) => {
        // A line four spaces in is a line of a text a model wrote, or a nested item of the host's settings, which
        // follows its parent item, never an empty line.
        if (!/^ {4}/.test(line)) return;
        if (/^ +- /.test(line)) {
          assert.notEqual(lines[index - 1], '', 'a nested item after an empty line: ' + line);
          return;
        }
        assert.ok(quotable.has(line.trimStart()), 'a line of the host is a code block: ' + line);
        // The first line of a block follows an empty line: no paragraph of the host takes it.
        if (!/^ {4}/.test(lines[index - 1]!))
          assert.equal(lines[index - 1], '', 'no empty line before ' + line);
      });
    }
    const hostileText = hostile(source).join('\n');
    const cases: Texts[] = [
      {
        ...NEUTRAL,
        objective: hostileText,
        verification: hostileText,
        requirement: hostileText,
        criterion: hostileText,
      },
      // An empty line first and last, a line of spaces, a line four spaces in, a line that a lazy paragraph would take.
      {
        objective: '\n\nFirst line\n   \n\nlast line\n\n',
        verification: '    indented\n- item\n## heading',
        requirement: '\n\ncontinues\n\n      more\n\n',
        criterion: '   \nthree spaces\n',
        risk: 'a risk with `ticks` and | a pipe',
      },
      ...Array.from({ length: count }, (_, n) => ({
        objective: generated(5 * n + 1, true),
        verification: generated(5 * n + 2, true),
        requirement: generated(5 * n + 3, true),
        criterion: generated(5 * n + 4, true),
        risk: generated(5 * n + 5, false),
      })),
    ];
    for (const texts of cases) {
      const shown = await documents(texts);
      assert.deepEqual(
        masked(shown.plan.split('\n')),
        masked(expectedFrom(reference.plan, texts)),
        JSON.stringify(texts),
      );
      assert.deepEqual(
        masked(shown.spec.split('\n')),
        masked(expectedFrom(reference.spec, texts)),
        JSON.stringify(texts),
      );
    }
  },
);
