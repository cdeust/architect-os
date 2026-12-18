import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Then, When, Given } from '@cucumber/cucumber';
import type { IntentForm, PlanForm } from '@architect-os/contracts';
import { canonicalIntent, IntentRefusal, parseIntent, renderIntentTemplate } from '@architect-os/contracts';
import {
  defaultIntentFormPath,
  defaultPlanFormPath,
  loadIntentForm,
  loadPlanForm,
  pluginIntentTemplatePath,
} from '../../src/infrastructure/forms.js';

interface FormEvidence {
  root: string;
  path?: string;
  intentForm?: IntentForm;
  planForm?: PlanForm;
  error?: unknown;
  canonical?: string;
}

const evidence = new WeakMap<object, FormEvidence>();
function state(world: object): FormEvidence {
  let item = evidence.get(world);
  if (!item) {
    item = { root: mkdtempSync(join(tmpdir(), 'aos-forms-')) };
    evidence.set(world, item);
  }
  return item;
}
After(function () {
  const item = evidence.get(this);
  if (item) rmSync(item.root, { recursive: true, force: true });
});

const list = (text: string) => text.split(', ');

When('I load the committed intent form', function () {
  assert.ok(defaultIntentFormPath().endsWith(join('tools', 'plan', 'intent-form.json')));
  state(this).intentForm = loadIntentForm();
});

Then('the intent form has the parts {string} in that order', function (titles: string) {
  assert.deepEqual(
    state(this).intentForm!.sections.map(({ title }) => title),
    list(titles),
  );
});

Then('the intent form requires every part but {string}', function (optional: string) {
  const form = state(this).intentForm!;
  assert.deepEqual(
    form.sections.filter(({ required }) => !required).map(({ title }) => title),
    list(optional),
  );
  assert.equal(form.title_prompt.startsWith('Required.'), true);
  for (const { required, prompt } of form.sections)
    assert.equal(prompt.startsWith(required ? 'Required.' : 'Optional.'), true, prompt);
});

Then("the intent form answers Spec's feature form {string}", function (labels: string) {
  // spec:.github/ISSUE_TEMPLATE/feature.yml, its four textarea labels, in their order.
  assert.deepEqual(
    state(this)
      .intentForm!.sections.filter(({ spec }) => spec !== undefined)
      .map(({ spec }) => spec),
    list(labels),
  );
});

Then(
  'the intent form closes the field {string} to {string}, of which the host plans {string}',
  function (label: string, values: string, accepted: string) {
    const field = state(this).intentForm!.fields.find((candidate) => candidate.label === label)!;
    assert.deepEqual(
      field.values!.map(({ value }) => value),
      list(values),
    );
    assert.deepEqual(
      field.values!.filter((value) => value.accepted).map(({ value }) => value),
      list(accepted),
    );
  },
);

Given('a copy of the intent form whose field {string} is optional', function (label: string) {
  const item = state(this);
  const copy = JSON.parse(readFileSync(defaultIntentFormPath(), 'utf8'));
  copy.fields.find((field: { label: string }) => field.label === label).required = false;
  item.path = join(item.root, 'optional.json');
  writeFileSync(item.path, JSON.stringify(copy));
});

When('the host reads, in that form, the complete intent without its line {string}', function (label: string) {
  const item = state(this);
  const form = loadIntentForm(item.path!);
  const text = intentText('complete')
    .split('\r\n')
    .filter((line) => !line.startsWith(`${label}:`))
    .join('\n');
  item.canonical = canonicalIntent(form, parseIntent(form, text));
});

Then('the canonical text has no line {string}', function (label: string) {
  const { canonical } = state(this);
  assert.ok(canonical!.startsWith('# Intent: Claim status self-service\n\nStatus: ready\n\n## Problem'));
  assert.equal(canonical!.includes(`${label}:`), false);
});

Then('the intent form asks for the fields {string}', function (labels: string) {
  const { fields } = state(this).intentForm!;
  assert.deepEqual(
    fields.map(({ label }) => label),
    list(labels),
  );
  assert.equal(
    fields.every(({ required }) => required),
    true,
  );
});

When('I load the committed Plan form', function () {
  assert.ok(defaultPlanFormPath().endsWith(join('tools', 'plan', 'plan-form.json')));
  state(this).planForm = loadPlanForm();
});

Then('the Plan form has the parts {string} in that order', function (titles: string) {
  assert.deepEqual(
    state(this).planForm!.sections.map(({ title }) => title),
    list(titles),
  );
});

Then('the Plan form requires every part but {string}', function (optional: string) {
  assert.deepEqual(
    state(this)
      .planForm!.sections.filter(({ required }) => !required)
      .map(({ title }) => title),
    list(optional),
  );
});

function brokenCopy(item: FormEvidence, name: string, defect: string, edit: (copy: any) => boolean): void {
  item.path = join(item.root, name);
  if (defect === 'missing file') {
    item.path = join(item.root, 'absent.json');
    return;
  }
  if (defect === 'malformed json') return writeFileSync(item.path, '{');
  if (defect === 'invalid utf8') return writeFileSync(item.path, Buffer.from([0x7b, 0xff, 0x7d]));
  const source = name === 'intent-form.json' ? defaultIntentFormPath() : defaultPlanFormPath();
  const copy = JSON.parse(readFileSync(source, 'utf8'));
  if (defect === 'byte order mark') return writeFileSync(item.path, `﻿${JSON.stringify(copy)}`);
  if (defect === 'wrong version') copy.version = 2;
  else if (defect === 'extra field') copy.note = 'informational';
  else assert.ok(edit(copy), defect);
  writeFileSync(item.path, JSON.stringify(copy));
}

Given('a broken copy of the intent form {string}', function (defect: string) {
  brokenCopy(state(this), 'intent-form.json', defect, (copy) => {
    const [first, second] = copy.sections;
    const status = copy.fields.find(({ label }: { label: string }) => label === 'Status');
    switch (defect) {
      case 'no section':
        copy.sections = [];
        return true;
      case 'duplicate section':
        second.title = first.title.toUpperCase();
        return true;
      case 'duplicate field':
        copy.fields[1].label = copy.fields[0].label;
        return true;
      case 'nothing required':
        for (const section of copy.sections) section.required = false;
        return true;
      case 'comment in prompt':
        first.prompt = 'Required. Ends the comment --> early.';
        return true;
      case 'two-line title':
        first.title = 'Problem\nStatement';
        return true;
      case 'markdown in title':
        first.title = '## Problem';
        return true;
      case 'title of 65 characters':
        first.title = 'A' + 'b'.repeat(63) + 'c';
        return true;
      case 'section extra field':
        first.hidden = true;
        return true;
      case 'prompt opens a comment':
        first.prompt = 'Required. Opens <!-- a comment.';
        return true;
      case 'prompt with a carriage return':
        first.prompt = 'Required. Two\rlines.';
        return true;
      case 'empty prompt':
        first.prompt = '';
        return true;
      case 'value extra field':
        status.values[0].note = 'informational';
        return true;
      case 'duplicate value':
        status.values[1].value = status.values[0].value;
        return true;
      case 'no accepted value':
        for (const value of status.values) value.accepted = false;
        return true;
      case 'empty values':
        status.values = [];
        return true;
      case 'value in capitals':
        status.values[0].value = 'Draft';
        return true;
      case 'value with a space':
        status.values[0].value = 'not ready';
        return true;
      case 'value prompt opens a comment':
        status.values[0].prompt = 'while <!-- open';
        return true;
      case 'value ending with a hyphen':
        status.values[0].value = 'draft-';
        return true;
      case 'value with two hyphens in a row':
        status.values[0].value = 'needs--review';
        return true;
    }
    return false;
  });
});

When('I attempt to load that intent form', function () {
  const item = state(this);
  try {
    loadIntentForm(item.path!);
  } catch (error) {
    item.error = error;
  }
});

Given('a broken copy of the Plan form {string}', function (defect: string) {
  brokenCopy(state(this), 'plan-form.json', defect, (copy) => {
    const [first, second] = copy.sections;
    switch (defect) {
      case 'missing part':
        copy.sections = copy.sections.filter(({ key }: { key: string }) => key !== 'policy');
        return true;
      case 'duplicate part':
        second.key = first.key;
        return true;
      case 'unknown part':
        first.key = 'assumptions';
        return true;
      case 'duplicate title':
        second.title = first.title;
        return true;
      case 'part extra field':
        first.hidden = true;
        return true;
      // The words the host writes as they stand into plan.md and spec.md (journal, §282).
      case 'missing lead':
        delete first.lead;
        return true;
      case 'lead with a link':
        first.lead = 'Read [this](http://e.test) first.';
        return true;
      case 'lead with HTML':
        first.lead = 'Read <b>this</b> first.';
        return true;
      case 'lead without a full stop':
        first.lead = 'The goal of the change';
        return true;
      case 'preface on two lines':
        copy.plan.preface = 'One line.\nTwo lines.';
        return true;
      case 'plan without its operator sentence':
        delete copy.plan.operator;
        return true;
      case 'operator sentence with a backtick':
        copy.plan.operator = 'Set by the `operator`.';
        return true;
      case 'missing spec':
        delete copy.spec;
        return true;
      case 'spec holds a part of the plan':
        copy.spec.sections.push('policy');
        return true;
      case 'spec repeats a part':
        copy.spec.sections.push(copy.spec.sections[0]);
        return true;
      case 'empty glossary':
        copy.glossary.terms = [];
        return true;
      case 'duplicate glossary term':
        copy.glossary.terms.push({ ...copy.glossary.terms[0] });
        return true;
      case 'glossary meaning with emphasis':
        copy.glossary.terms[0].meaning = 'Something **bold**.';
        return true;
      // The words of report.md, the report of a step after its reviews (journal, §287).
      case 'missing report':
        delete copy.report;
        return true;
      case 'report with six parts':
        copy.report.sections.pop();
        return true;
      case 'report part unknown':
        copy.report.sections[0].key = 'summary';
        return true;
      case 'report duplicate part':
        copy.report.sections[1].key = copy.report.sections[0].key;
        return true;
      case 'report duplicate title':
        copy.report.sections[1].title = copy.report.sections[0].title;
        return true;
      case 'report lead with HTML':
        copy.report.sections[0].lead = 'Read <b>this</b> first.';
        return true;
      case 'report without limits':
        copy.report.limits = [];
        return true;
      case 'report limit with a link':
        copy.report.limits[0] = 'Read [this](http://e.test) first.';
        return true;
      case 'report quoted sentence on two lines':
        copy.report.quoted = 'One line.\nTwo lines.';
        return true;
      case 'report without terms':
        copy.report.terms = [];
        return true;
      case 'report term already in the glossary':
        copy.report.terms.push({ ...copy.glossary.terms[0] });
        return true;
    }
    return false;
  });
});

When('I attempt to load that Plan form', function () {
  const item = state(this);
  try {
    loadPlanForm(item.path!);
  } catch (error) {
    item.error = error;
  }
});

Then('loading that form fails', function () {
  assert.ok(state(this).error instanceof Error);
});

Then('the form loader refuses the invalid UTF-8', function () {
  const { error } = state(this);
  assert.ok(error instanceof TypeError);
  assert.equal((error as NodeJS.ErrnoException).code, 'ERR_ENCODING_INVALID_ENCODED_DATA');
});

Then('the committed plugin intent template equals the template rendered from the intent form', function () {
  assert.equal(readFileSync(pluginIntentTemplatePath(), 'utf8'), renderIntentTemplate(loadIntentForm()));
});

const HEADER = [
  '<!-- a note -->',
  '# Intent: Claim status self-service',
  '',
  'Author: J. Ortiz',
  'Status: ready',
];
const PARTS: Record<string, string> = {
  Problem: 'Customers phone to ask where their claim is.\n\nHandlers spend a third of calls on it.',
  'Proposed outcome': 'Customers see the status in the portal.',
  'Affected users and systems': 'Claims handlers, portal team.',
  Constraints: 'No new PII in the portal session. MEDIUM.',
  'Alternatives considered': 'A status line by SMS: refused, no consent.',
  'Open questions': 'Do loss adjusters need access too?',
};
// The heading keeps a trailing space: the host trims a heading before it compares it with the form.
const part = (title: string, text = PARTS[title]!) => ['', `## ${title} `, '', `<!-- guidance -->`, text, ''];
const all = Object.keys(PARTS);
const required = all.slice(0, 4);

/** A Problem that quotes a fenced code block; the host keeps it as written, `## ` and comment delimiters included. */
const FENCED: Record<string, string> = {
  'backtick fence': 'It reads:\n\n```markdown\n## Risks\n<!-- not guidance -->\n```\n\nAnd stops.',
  'tilde fence': 'It reads:\n\n~~~\n## Risks\n~~~',
  'longer closing fence': '```\n## Risks\n`````\nAfter the block.',
  'shorter fence inside a longer one': '````\n```\n## Risks\n```\n````',
  'indented fence': 'Quoted:\n   ```\n## Risks\n   ```',
  'tilde inside a backtick fence': '```\n~~~\n## Risks\n```',
  // A run that does not start its line, or that text follows, closes no fence.
  'a line ending in backticks inside a fence': '```\necho ```\n## Risks\n```',
  'a line of backticks with text inside a fence': '```\n``` not a close\n## Risks\n```',
  'a closing fence with trailing spaces': '```\n## Risks\n```  \nAfter the block.',
};

/** A Problem the host reads by its closed grammar: the source, then the text Spec receives. */
const READ: Record<string, readonly [string | undefined, string]> = {
  'a code span holding a comment': [
    'Remove `<!-- note -->` from the output.',
    'Remove `<!-- note -->` from the output.',
  ],
  'a code span holding a comment opener': ['Strip every `<!--` token.', 'Strip every `<!--` token.'],
  'a longer code span holding a backtick': ['Use ``a ` <!-- b`` here.', 'Use ``a ` <!-- b`` here.'],
  'two code spans on one line': ['Use `a` or `<!-- b -->`.', 'Use `a` or `<!-- b -->`.'],
  'an escaped comment opener': ['Write \\<!-- literally.', 'Write \\<!-- literally.'],
  'escaped backticks around a comment': ['A \\`<!-- x -->\\` pair.', 'A \\`\\` pair.'],
  'a backslash before a letter': ['C:\\path <!-- x -->ok', 'C:\\path ok'],
  'indented code': ['    const x = 1;\n    foo();', '    const x = 1;\n    foo();'],
  'an inline comment': ['Customers <!-- note --> phone.', 'Customers  phone.'],
  'empty comments': ['A <!-->B <!--->C <!---->D', 'A B C D'],
  'a block comment between two paragraphs': ['First.\n<!-- note -->\nSecond.', 'First.\n\nSecond.'],
  'a block comment indented by three spaces': ['First.\n   <!-- note -->\nSecond.', 'First.\n\nSecond.'],
  'a block comment that spans a heading': ['First.\n<!-- a\n## Risks\nb -->\nSecond.', 'First.\n\nSecond.'],
  'a block comment closed with spaces after it': ['First.\n<!-- a\nb -->  \nSecond.', 'First.\n\nSecond.'],
  'a code span left open without a comment': ['Run `foo\nbar --> baz.', 'Run `foo\nbar --> baz.'],
  'a code span left open, then a new paragraph': ['Run `foo\n\nThen <!-- x -->bar.', 'Run `foo\n\nThen bar.'],
  // Built by `intentText`: the heading of the next part follows the open run directly.
  'a code span left open, then a heading': [undefined, 'Run `foo'],
  'trailing spaces of a line kept': ['First.  \nSecond.', 'First.  \nSecond.'],
  'a closed code span, then a comment': ['Use `a` <!-- b --> here.', 'Use `a`  here.'],
  'a code span left open, then a fence': [
    'Run `foo\n```\nx\n```\nThen <!-- x -->bar.',
    'Run `foo\n```\nx\n```\nThen bar.',
  ],
  'a code span left open, then a block comment': [
    'Run `foo\n<!-- note -->\nThen <!-- x -->bar.',
    'Run `foo\n\nThen bar.',
  ],
  'a third-level heading in a part': ['First.\n### Detail\nSecond.', 'First.\n### Detail\nSecond.'],
  'text indented by three spaces with a comment': ['   Text <!-- x --> here.', '   Text  here.'],
  // Two tildes open no fence: the parts after this line stay parts.
  'two tildes starting a line': ['~~Old~~ wording.', '~~Old~~ wording.'],
  // Only a tab in the indentation makes a line indented code.
  'a tab inside a line with a comment': ['Text\twith a tab <!-- x --> here.', 'Text\twith a tab  here.'],
  // A run is measured where it starts: the earlier, longer span does not leave the later one open.
  'code spans of two lengths, then a comment': [
    'Use ``a`` and `b`.\nThen <!-- x -->c.',
    'Use ``a`` and `b`.\nThen c.',
  ],
  'a backslash before a space, then a comment': ['A \\ <!-- x -->b.', 'A \\ b.'],
  'a backslash at the end of a line': ['A path C:\\\nSecond.', 'A path C:\\\nSecond.'],
  'a block comment closed on a line that starts with its closer': [
    'First.\n<!-- a\n-->\nSecond.',
    'First.\n\nSecond.',
  ],
};

/** A Problem the host refuses by name, with the code it names. */
const REFUSED: Record<string, string> = {
  'a comment left open': 'Customers phone <!-- unfinished',
  'a comment that spans lines': 'Customers phone <!-- a note\nover lines --> to ask.',
  'a code span left open before a comment': 'Run `foo <!-- x --> bar.',
  'a code span that spans lines over a comment': 'Run `foo\nbar <!-- x --> baz` now.',
  'a comment on an indented line': '    code <!-- x -->',
  'a comment after a tab': ' \tcode <!-- x -->',
  'a comment after a tab at the start of a line': '\tcode <!-- x -->',
  'a comment opening a line indented by four spaces': '    <!-- x -->',
  'text after a block comment': '<!-- note --> Customers phone.',
  "text after a block comment's closing line": '<!-- a\nb --> Customers phone.',
};

/** Each case is the complete intent with one change. */
function intentText(variant: string): string {
  const header = [...HEADER];
  let titles = all;
  const extra: string[] = [];
  const problem = FENCED[variant] ?? READ[variant]?.[0] ?? REFUSED[variant];
  if (problem !== undefined)
    return [...header, ...part('Problem', problem), ...all.slice(1).flatMap((t) => part(t))].join('\n');
  switch (variant) {
    case 'complete':
      break;
    case 'a fence left open':
      // Everything after an open fence is its text: the parts below it are not parts.
      return [...header, ...part('Problem', '```\nquoted'), ...all.slice(1).flatMap((t) => part(t))].join(
        '\n',
      );
    case 'a fence with backticks in its info string':
      // Not a fence in CommonMark: the `## ` line below it is a part, an unknown one.
      return [
        ...header,
        ...part('Problem', '```a`b\n## Risks\n```'),
        ...all.slice(1).flatMap((t) => part(t)),
      ].join('\n');
    case 'a fence indented by four spaces':
      // Indented code, not a fence: the `## ` line below it is a part, an unknown one.
      return [
        ...header,
        ...part('Problem', '    ```\n## Risks\n    ```'),
        ...all.slice(1).flatMap((t) => part(t)),
      ].join('\n');
    case 'a heading indented by three spaces':
    case 'a heading after a tab':
    case 'a heading with a comment':
    case 'a heading indented by four spaces':
    case 'a heading glued after a comment': {
      const glued: Record<string, string> = {
        'a heading indented by three spaces': '   ## Proposed outcome',
        'a heading after a tab': '##\tProposed outcome',
        'a heading with a comment': '## Proposed outcome <!-- guidance -->',
        'a heading indented by four spaces': '    ## Proposed outcome',
        'a heading glued after a comment': '<!-- note -->## Proposed outcome',
      };
      return [...header, ...all.flatMap((t) => part(t))]
        .join('\n')
        .replace('## Proposed outcome ', glued[variant]!);
    }
    case 'a code span left open, then a heading':
      // The heading ends the paragraph: the comment on the line after it is read, not refused.
      return [
        ...header,
        '',
        '## Problem',
        'Run `foo',
        '## Proposed outcome',
        'Customers see the status <!-- g -->in the portal.',
        ...all.slice(2).flatMap((t) => part(t)),
      ].join('\n');
    case 'a title line with a comment, first in the document':
      // No block comment before it: the title line is the first line the host reads.
      return [
        '# Intent: Claim status self-service <!-- a note -->',
        ...HEADER.slice(2),
        ...all.flatMap((t) => part(t)),
      ].join('\n');
    case 'a header line of spaces':
      header.splice(4, 0, '   ');
      break;
    case 'an empty document':
      return '';
    case 'a block comment left open':
      // Last in the document: no later line closes it.
      extra.push('', '<!-- unfinished', 'Customers phone.');
      break;
    case 'required parts only':
      titles = required;
      break;
    case 'without Problem':
      titles = all.filter((title) => title !== 'Problem');
      break;
    case 'without Constraints':
      titles = all.filter((title) => title !== 'Constraints');
      break;
    case 'empty Problem':
      return [
        ...header,
        ...part('Problem', '<!-- still to write -->'),
        ...all.slice(1).flatMap((t) => part(t)),
      ].join('\n');
    case 'unfilled template':
      return renderIntentTemplate(loadIntentForm());
    case 'without heading':
      header.splice(1, 1);
      break;
    case 'without Author':
      header.splice(3, 1);
      break;
    case 'Status draft':
    case 'Status outside its values':
    case 'Status in capitals': {
      const status: Record<string, string> = {
        'Status draft': 'Status: draft',
        'Status outside its values': 'Status: banana',
        'Status in capitals': 'Status: Ready',
      };
      header[4] = status[variant]!;
      break;
    }
    case 'Status twice':
      header.push('Status: ready');
      break;
    case 'stray header line':
      header.push('Owner: claims');
      break;
    case 'unknown part':
      extra.push('', '## Risks', '', 'None known.');
      break;
    case 'a heading without a title':
      extra.push('', '##', '', 'None known.');
      break;
    case 'Problem twice':
      titles = ['Problem', ...all];
      break;
    case 'Problem again at the end':
      extra.push(...part('Problem'));
      break;
    case 'parts out of order':
      titles = ['Proposed outcome', 'Problem', ...all.slice(2)];
      break;
    default:
      assert.fail(variant);
  }
  return [...header, ...titles.flatMap((title) => part(title)), ...extra].join('\r\n');
}

When('the host reads the intent {string}', function (variant: string) {
  const item = state(this);
  const form = loadIntentForm();
  try {
    item.canonical = canonicalIntent(form, parseIntent(form, intentText(variant)));
  } catch (error) {
    item.error = error;
  }
});

Then('the intent is accepted with the canonical text {string}', function (variant: string) {
  const titles = variant === 'complete' ? all : required;
  assert.equal(state(this).error, undefined);
  assert.equal(
    state(this).canonical,
    [
      '# Intent: Claim status self-service',
      '',
      'Author: J. Ortiz',
      'Status: ready',
      ...titles.flatMap((title) => ['', `## ${title}`, '', PARTS[title]!]),
    ].join('\n'),
  );
});

Then('the intent is accepted with its Problem {string} kept as written', function (variant: string) {
  const problem = FENCED[variant] ?? assert.fail(variant);
  assertProblem(this, problem);
});

Then('the intent is accepted with its Problem {string} read by the grammar', function (variant: string) {
  assertProblem(this, (READ[variant] ?? assert.fail(variant))[1]);
});

function assertProblem(world: object, problem: string) {
  assert.equal(state(world).error, undefined);
  assert.equal(
    state(world).canonical,
    [
      '# Intent: Claim status self-service',
      '',
      'Author: J. Ortiz',
      'Status: ready',
      ...all.flatMap((title) => ['', `## ${title}`, '', title === 'Problem' ? problem : PARTS[title]!]),
    ].join('\n'),
  );
}

Then('the intent is refused with {string}', function (refusal: string) {
  const { error, canonical } = state(this);
  assert.equal(canonical, undefined);
  assert.ok(error instanceof IntentRefusal);
  assert.equal(error.message, refusal);
  assert.equal(error.code, refusal.split(':')[0]);
});

Given(
  'a copy of the intent form whose field {string} closes to {string}',
  function (label: string, values: string) {
    const item = state(this);
    const copy = JSON.parse(readFileSync(defaultIntentFormPath(), 'utf8'));
    copy.fields.find((field: { label: string }) => field.label === label).values = list(values).map(
      (value) => ({
        value,
        accepted: true,
        prompt: 'when it applies.',
      }),
    );
    item.path = join(item.root, 'values.json');
    writeFileSync(item.path, JSON.stringify(copy));
  },
);

Then('that intent form closes the field {string} to {string}', function (label: string, values: string) {
  const field = loadIntentForm(state(this).path!).fields.find((candidate) => candidate.label === label)!;
  assert.deepEqual(
    field.values!.map(({ value }) => value),
    list(values),
  );
});

Given('a copy of the intent form whose titles reach the edges of the title rule', function () {
  const item = state(this);
  const copy = JSON.parse(readFileSync(defaultIntentFormPath(), 'utf8'));
  // Every character a title may hold, each kind of first and last character, the shortest and the longest title.
  const titles = ["aQ0 ,'/()-Z", 'Ab', 'A9', 'A(b)', 'A' + 'b'.repeat(62) + 'c'];
  titles.forEach((title, index) => (copy.sections[index].title = title));
  item.path = join(item.root, 'edges.json');
  writeFileSync(item.path, JSON.stringify(copy));
});

Then('that intent form is accepted with those titles', function () {
  const item = state(this);
  assert.deepEqual(
    loadIntentForm(item.path!)
      .sections.slice(0, 5)
      .map(({ title }) => title),
    ["aQ0 ,'/()-Z", 'Ab', 'A9', 'A(b)', 'A' + 'b'.repeat(62) + 'c'],
  );
});
