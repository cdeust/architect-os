import { Given, Then, When } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemText } from '../../src/application/markdown.js';
import { preparePlan, type PlanSources } from '../../src/application/prepare.js';
import { planApprovalOf, renderPlanSummary, verifiedPlanApproval } from '../../src/application/summary.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';

// The documents of journal §282, laid out by the host from a committed Plan fixture and compared with their committed
// reference renders: what the client reads on GitHub, byte for byte.

interface World {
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

function laid(world: World): Laid {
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

When('its first requirement reads {string}', function (this: World, text: string) {
  const item = laid(this);
  const define = JSON.parse(item.sources.define);
  define.handoff.requirements[0].text = text;
  // The Define of a reviewed Plan is bound by its digest: the change goes to a plain proposal of the same Plan.
  const proposal = JSON.parse(item.sources.proposal).reviewed_plan.proposal;
  item.sources = {
    ...item.sources,
    define: JSON.stringify(define) + '\n',
    proposal: JSON.stringify(proposal),
  };
});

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
  'spec.md shows the requirement as {string}, and holds no heading or tag of its own',
  function (this: World, shown: string) {
    const spec = laid(this).draft!.files['spec.md']!;
    assert.ok(spec.includes('\n- **FR-1**: ' + shown + '\n'), spec);
    const form = loadPlanForm();
    const titles = form.spec.sections.map((key) => form.sections.find((part) => part.key === key)!.title);
    assert.deepEqual(
      spec.split('\n').filter((line) => line.startsWith('#')),
      [
        '# ' + form.spec.heading + ': clsx-set',
        ...form.sections
          .filter(({ title }) => titles.includes(title))
          .map(({ key, title }) => '## ' + title + (key === 'acceptance' ? ' (3)' : '')),
        '## ' + form.glossary.title,
      ],
    );
    // Outside the escaped text, the page holds no link, image or tag of its own: the one tag the host writes is the
    // <span> that keeps a `$` or an `@` from GitHub. What GitHub makes of the text is the scenario of its render.
    assert.equal(/(?<!\\)\[|(?<!\\)<(?!\/?span>)/.test(spec), false);
  },
);

// What GitHub makes of the text a model wrote (journal, §282): the source lines, the Markdown the host lays out from
// them, and the HTML `gh api markdown` (mode gfm) returned for that Markdown, captured once and committed together. A
// change of the escaping changes the Markdown, which then no longer matches the render: capture it again.
const READABLE = join(FIXTURES, 'readable');

Then(
  'the hostile lines of {string}, laid out as list items, are the Markdown {string}',
  function (source: string, markdown: string) {
    const lines = readFileSync(join(READABLE, source), 'utf8')
      .split('\n')
      .filter((line) => line !== '');
    assert.equal(
      lines.map((line) => '- ' + itemText(line)).join('\n') + '\n',
      readFileSync(join(READABLE, markdown), 'utf8'),
    );
  },
);

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

Then(
  'the GitHub render {string} holds no link, image, mention or formula, and shows each line of {string} as written',
  function (render: string, source: string) {
    const html = readFileSync(join(READABLE, render), 'utf8');
    for (const transformed of ['<a ', '<img', 'math-renderer', 'user-mention', '<math', 'href='])
      assert.equal(html.includes(transformed), false, transformed);
    const text = html
      .replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot|#39);/g, (_entity, name: string) => ENTITIES[name]!);
    for (const line of readFileSync(join(READABLE, source), 'utf8').split('\n'))
      if (line !== '') assert.ok(text.includes(line), line);
  },
);
