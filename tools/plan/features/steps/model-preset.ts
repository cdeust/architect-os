import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { parseModelPreset, type ModelPreset } from '@architect-os/contracts';
import {
  defaultModelPresetPath,
  loadHostedModelPreset,
  loadModelPreset,
} from '../../src/infrastructure/model-preset.js';

interface World {
  state: Record<string, unknown>;
}

interface PresetFixture {
  root: string;
  path?: string;
  loaded?: ModelPreset;
  error?: unknown;
}

const presetFixtures = new WeakMap<World, PresetFixture>();

function getPresetFixture(world: World): PresetFixture {
  let item = presetFixtures.get(world);
  if (!item) {
    item = { root: mkdtempSync(join(tmpdir(), 'aos-model-preset-')) };
    presetFixtures.set(world, item);
  }
  return item;
}

After<World>(function () {
  const item = presetFixtures.get(this);
  if (item) rmSync(item.root, { recursive: true, force: true });
});

When('I load the default model preset', function (this: World) {
  const item = getPresetFixture(this);
  assert.ok(defaultModelPresetPath().endsWith(join('tools', 'plan', 'models.json')));
  item.loaded = loadModelPreset();
});

Then(
  'the model preset defines the Anthropic Fable 5.2, Sonnet\\/Haiku, and Opus 5.6 routing',
  function (this: World) {
    const item = getPresetFixture(this);
    assert.deepEqual(item.loaded, {
      version: 1,
      planning: {
        drafter: { provider: 'anthropic', model: 'claude-fable-5-2' },
        reviewer: { provider: 'anthropic', model: 'claude-opus-5-6' },
        panel_reviewer: { provider: 'anthropic', model: 'claude-sonnet-5-6' },
      },
      execution: {
        build: { provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'medium' },
        build_fast: { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'medium' },
        review: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'medium' },
      },
    });
  },
);

Given('a custom model preset override file', function (this: World) {
  const item = getPresetFixture(this);
  item.path = join(item.root, 'custom-models.json');
  writeFileSync(
    item.path,
    JSON.stringify({
      version: 1,
      planning: {
        drafter: { provider: 'anthropic', model: 'claude-sonnet-5-6' },
        reviewer: { provider: 'anthropic', model: 'claude-opus-5-6' },
        panel_reviewer: { provider: 'anthropic', model: 'claude-haiku-5-5' },
      },
      execution: {
        build: { provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'xhigh' },
        build_fast: { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low' },
        review: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'max' },
      },
    }),
  );
});

When('I load the model preset from the override path', function (this: World) {
  const item = getPresetFixture(this);
  item.loaded = loadModelPreset(item.path!);
});

Then('the loaded model preset matches the custom override', function (this: World) {
  const item = getPresetFixture(this);
  assert.deepEqual(item.loaded, {
    version: 1,
    planning: {
      drafter: { provider: 'anthropic', model: 'claude-sonnet-5-6' },
      reviewer: { provider: 'anthropic', model: 'claude-opus-5-6' },
      panel_reviewer: { provider: 'anthropic', model: 'claude-haiku-5-5' },
    },
    execution: {
      build: { provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'xhigh' },
      build_fast: { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low' },
      review: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'max' },
    },
  });
});

Given('a broken model preset {string}', function (this: World, defect: string) {
  const item = getPresetFixture(this);
  item.path = join(item.root, 'broken-models.json');
  const valid = loadModelPreset();
  const copy = JSON.parse(JSON.stringify(valid));
  switch (defect) {
    case 'missing file':
      item.path = join(item.root, 'does-not-exist.json');
      return;
    case 'malformed json':
      writeFileSync(item.path, '{');
      return;
    case 'invalid utf8':
      writeFileSync(item.path, Buffer.from([0x7b, 0xff, 0x7d]));
      return;
    case 'byte order mark':
      writeFileSync(item.path, `\uFEFF${JSON.stringify(copy)}`);
      return;
    case 'wrong version':
      copy.version = 2;
      break;
    case 'extra field':
      copy.extra = true;
      break;
    case 'invalid provider':
      copy.planning.drafter.provider = 'not-provider';
      break;
    case 'wrong id prefix':
      copy.execution.build.model = '_model';
      break;
    case 'wrong id suffix':
      copy.execution.build.model = 'model!';
      break;
    case 'google execution':
      copy.execution.build.provider = 'google';
      break;
    case 'other provider review':
      copy.execution.review.provider = 'openai';
      break;
    case 'invalid effort':
      copy.execution.review.effort = 'ultra';
      break;
    case 'same planning model':
      copy.planning.reviewer.model = copy.planning.drafter.model;
      break;
    case 'no panel reviewer':
      delete copy.planning.panel_reviewer;
      break;
    case 'panel as the drafter':
      copy.planning.panel_reviewer.model = copy.planning.drafter.model;
      break;
    case 'panel as the reviewer':
      copy.planning.panel_reviewer.model = copy.planning.reviewer.model;
      break;
    case 'other provider panel':
      copy.planning.panel_reviewer.provider = 'google';
      break;
    default:
      assert.fail(defect);
  }
  writeFileSync(item.path, JSON.stringify(copy));
});

When('I attempt to load that model preset', function (this: World) {
  const item = getPresetFixture(this);
  try {
    loadModelPreset(item.path!);
  } catch (error) {
    item.error = error;
  }
});

Then('loading the model preset fails', function (this: World) {
  const item = getPresetFixture(this);
  assert.ok(item.error instanceof Error);
});

Then('the Anthropic preset accepts the full supported effort range', function () {
  const valid = loadModelPreset();
  const expected = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
  for (const effort of expected) {
    const candidate = {
      ...valid,
      execution: { ...valid.execution, build: { ...valid.execution.build, effort } },
    };
    assert.deepEqual(parseModelPreset(candidate), candidate);
  }
});

Then('the model loader refuses to repair the invalid UTF-8', function (this: World) {
  const { error } = getPresetFixture(this);
  assert.ok(error instanceof TypeError);
  assert.equal((error as NodeJS.ErrnoException).code, 'ERR_ENCODING_INVALID_ENCODED_DATA');
});

Then(
  'a custom preset can select three independently named OpenAI planning models without changing execution',
  () => {
    const base = loadModelPreset();
    const candidate = {
      ...base,
      planning: {
        drafter: { provider: 'openai', model: 'fixture-drafter' },
        reviewer: { provider: 'openai', model: 'fixture-reviewer' },
        panel_reviewer: { provider: 'openai', model: 'fixture-panel' },
      },
    };
    assert.deepEqual(parseModelPreset(candidate), candidate);
  },
);

const page = 'https://developers.openai.com/api/docs/models/';
const published = {
  'gpt-6.3-astra': { maxInputTokens: 922_000, source: page + 'gpt-6.3-astra' },
  'gpt-6.2-sol': { maxInputTokens: 922_000, source: page + 'gpt-6.2-sol' },
};

Then('the host accepts OpenAI execution roles with their pinned models and effort', () => {
  const copy = {
    ...loadModelPreset(),
    execution: {
      build: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
      build_fast: { provider: 'openai', model: 'gpt-6.2-sol', effort: 'low' },
      review: { provider: 'openai', model: 'gpt-6.2-sol', effort: 'high' },
    },
  };
  assert.deepEqual(parseModelPreset(copy), copy);
  assert.throws(() =>
    parseModelPreset({
      ...copy,
      execution: { ...copy.execution, review: { ...copy.execution.review, effort: 'max' } },
    }),
  );
  assert.throws(() =>
    parseModelPreset({
      ...copy,
      execution: { ...copy.execution, review: { ...copy.execution.review, model: 'claude-opus-5-6' } },
    }),
  );
});

Then('the hosted OpenAI preset is refused with {string}', (defect: string) => {
  const hosted = loadHostedModelPreset('openai');
  const { 'gpt-6.3-astra': astra, 'gpt-6.2-sol': sol } = published;
  const missing: Record<string, object | undefined> = {
    'no published figure': undefined,
    'no figure for the model that builds': { 'gpt-6.2-sol': sol },
    'no figure for the model that reviews': { 'gpt-6.3-astra': astra },
  };
  const broken: Record<string, object> = {
    'an empty figure': { ...astra, maxInputTokens: 0 },
    'a fractional figure': { ...astra, maxInputTokens: 1.5 },
    'a page without https': { ...astra, source: astra.source.replace('https', 'http') },
    'a page of another scheme': { ...astra, source: 'xhttps://a.example' },
    'a page of a longer scheme': { ...astra, source: 'httpsx://a.example' },
    'no page': { maxInputTokens: astra.maxInputTokens },
    'another field': { ...astra, limit: 1 },
  };
  assert.ok(defect in missing || defect in broken);
  const changed = defect in missing ? missing[defect] : { ...published, 'gpt-6.3-astra': broken[defect] };
  const load = () => parseModelPreset({ ...hosted, published: changed });
  // A workstation does not need the figure: only the hosted route refuses a preset without it.
  if (defect in missing) assert.doesNotThrow(load);
  assert.throws(() => loadHostedModelPreset('openai', load), {
    message: 'HOSTED_PROVIDER_PRESET_UNAVAILABLE',
  });
});

Then(
  'the committed hosted OpenAI preset keeps three planning models and distinct Build and Review roles',
  () => {
    const expected = {
      version: 1,
      planning: {
        drafter: { provider: 'openai', model: 'gpt-6.3-astra' },
        reviewer: { provider: 'openai', model: 'gpt-6.2-sol' },
        panel_reviewer: { provider: 'openai', model: 'gpt-6.1-sol' },
      },
      execution: {
        build: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' },
        build_fast: { provider: 'openai', model: 'gpt-6.2-sol', effort: 'low' },
        review: { provider: 'openai', model: 'gpt-6.2-sol', effort: 'high' },
      },
      published,
    };
    assert.deepEqual(loadHostedModelPreset('openai'), expected);
    assert.deepEqual(loadHostedModelPreset('anthropic'), loadModelPreset());
    for (const changes of [
      { planning: { ...expected.planning, reviewer: expected.planning.drafter } },
      { execution: { ...expected.execution, review: loadModelPreset().execution.review } },
      { planning: { ...expected.planning, panel_reviewer: loadModelPreset().planning.panel_reviewer } },
    ])
      assert.throws(() =>
        loadHostedModelPreset('openai', () => parseModelPreset({ ...expected, ...changes })),
      );
  },
);

Then('the hosted preset enforces exclusive provider case {string}', (kind: string) => {
  const initial = loadModelPreset();
  const dedicated = parseModelPreset({
    ...initial,
    published,
    planning: {
      drafter: { provider: 'openai', model: 'fixture-drafter' },
      reviewer: { provider: 'openai', model: 'fixture-reviewer' },
      panel_reviewer: { provider: 'openai', model: 'fixture-panel' },
    },
    execution: {
      build: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' },
      build_fast: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'low' },
      review: { provider: 'openai', model: 'gpt-6.2-sol', effort: 'high' },
    },
  });
  const requested = kind === 'legacy' ? 'anthropic' : kind === 'unavailable' ? 'google' : 'openai';
  let calls = 0;
  const load = (path?: string) => {
    calls++;
    assert.ok(
      path?.endsWith(kind === 'legacy' ? '/models.json' : '/models-openai.json') ||
        path?.endsWith(kind === 'legacy' ? '\\models.json' : '\\models-openai.json'),
    );
    if (kind === 'missing') throw Error('missing');
    if (kind === 'mixed providers') return { ...dedicated, execution: initial.execution };
    return kind === 'dedicated' ? dedicated : initial;
  };
  if (kind === 'dedicated' || kind === 'legacy')
    assert.deepEqual(loadHostedModelPreset(requested, load), kind === 'dedicated' ? dedicated : initial);
  else
    assert.throws(() => loadHostedModelPreset(requested, load), {
      message:
        kind === 'missing'
          ? 'HOSTED_PROVIDER_PRESET_UNAVAILABLE'
          : kind === 'unavailable'
            ? 'HOSTED_PROVIDER_UNAVAILABLE'
            : 'HOSTED_PROVIDER_PRESET_MISMATCH',
    });
  assert.equal(calls, kind === 'unavailable' ? 0 : 1);
});
