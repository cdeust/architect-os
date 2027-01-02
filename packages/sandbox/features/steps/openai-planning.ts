import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { ZodError } from 'zod';
import {
  planningInstructions,
  subscriptionPlanningSession,
  subscriptionReviewSession,
} from '../../src/openai-planning.js';
import { usageJournal } from '../../src/tool.js';
import { responsesText } from '../../src/responses-text.js';
import { storedAccount } from '../../src/openai-keychain.js';
import { PKG } from './helpers.js';

const promptFile = (name: string) => readFileSync(join(PKG, 'prompts', name), 'utf8');

Then('the subscription planner refuses a prompt copy with {string}', (damage: string) => {
  const root = mkdtempSync(join(tmpdir(), 'aos-prompt-'));
  try {
    const dir = join(root, 'prompts');
    mkdirSync(dir);
    if (damage !== 'no base')
      writeFileSync(join(dir, 'spec.md'), damage === 'blank base' ? '   ' : promptFile('spec.md'));
    const checks = JSON.parse(promptFile('spec-openai.json'));
    switch (damage) {
      case 'missing heading':
        delete checks.heading;
        break;
      case 'missing API rule':
        delete checks.apiResults;
        break;
      case 'missing publication rule':
        delete checks.beforePublication;
        break;
      case 'blank rule':
        checks.apiResults = '   ';
        break;
      case 'non-text rule':
        checks.beforePublication = false;
        break;
      case 'unknown field':
        checks.extra = 'another rule';
        break;
    }
    const bytes = Buffer.from(damage === 'malformed JSON' ? '{' : JSON.stringify(checks));
    if (damage === 'invalid UTF-8') bytes[bytes.indexOf(checks.heading)] = 0xff;
    if (damage !== 'no supplement') writeFileSync(join(dir, 'spec-openai.json'), bytes);
    const load = () => planningInstructions(root);
    if (damage === 'no base' || damage === 'no supplement') assert.throws(load, { code: 'ENOENT' });
    else if (damage === 'invalid UTF-8') assert.throws(load, { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
    else if (damage === 'malformed JSON') assert.throws(load, SyntaxError);
    else assert.throws(load, ZodError);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

function fixture(kind: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-openai-planning-')));
  const dir = join(root, 'state', 'openai');
  mkdirSync(join(root, 'state'), { mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  const model = 'fixture-native-model';
  // The owner lists as many models as they want, under names as long as the provider gives them.
  const others = Array.from({ length: 40 }, (_, n) => `other-${n}-${'x'.repeat(200)}`);
  const policy = { models: [model, ...others], bytes: 8192, tokens: 1000 };
  const review = kind === 'review' || kind === 'private review required';
  if (kind !== 'missing host')
    writeFileSync(join(dir, 'host-id'), 'urn:uuid:00000000-0000-4000-8000-000000000000', { mode: 0o600 });
  if (kind !== 'missing policy')
    writeFileSync(
      join(dir, 'planning.json'),
      JSON.stringify({
        ...policy,
        ...(kind === 'missing model list' && { models: [] }),
        ...(kind === 'invalid policy' && { bytes: 0 }),
        ...(kind === 'duplicate model' && { models: [model, model] }),
      }),
      { mode: 0o600 },
    );
  // The runtime sets umask 077; explicitly change this fixture's bits rather than relying on creation mode.
  if (kind === 'wrong mode') chmodSync(join(dir, 'planning.json'), 0o644);
  if (kind !== 'missing registration')
    writeFileSync(
      join(dir, 'registration.json'),
      JSON.stringify({
        issuer: 'https://auth.openai.com',
        client_id: 'oaiapp_fixture',
        accountHash: 'a'.repeat(64),
      }),
      { mode: 0o600 },
    );
  let opens = 0,
    closes = 0,
    reads = 0,
    inferences = 0;
  if (review) writeFileSync(join(dir, 'ci-review.json'), JSON.stringify(policy), { mode: 0o600 });
  if (kind === 'private review required') chmodSync(join(dir, 'ci-review.json'), 0o644);
  const session = (review ? subscriptionReviewSession : subscriptionPlanningSession)(
    root,
    (host, name, path) => {
      opens++;
      assert.equal(path, dir);
      assert.equal(name, model);
      assert.equal(host.previous?.client_id, 'oaiapp_fixture');
      return {
        close: () => {
          closes++;
        },
        ready: async () => {
          reads++;
          return kind !== 'no usable grant';
        },
        access: async () => 'fixture-host-only',
      };
    },
    (settings, prompt, effort) => {
      assert.equal(settings.streamType, review ? undefined : 'verify-events');
      return responsesText(
        {
          ...settings,
          upstream: async (url, init) => {
            inferences++;
            assert.equal(url, 'https://api.openai.com/v1/responses');
            assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-host-only');
            const body = JSON.parse(Buffer.from(init!.body as Uint8Array).toString());
            assert.equal(body.model, model);
            assert.equal(body.instructions.includes('deep equality'), !review);
            assert.equal(body.instructions.includes('before publication'), !review);
            assert.ok(
              body.instructions.startsWith(
                review ? '# Native independent PR review' : '# Spec planning session',
              ),
            );
            const checks = JSON.parse(promptFile('spec-openai.json'));
            const instructions = review
              ? promptFile('ci-openai.md')
              : [
                  promptFile('spec.md'),
                  '## ' + checks.heading,
                  '',
                  '- ' + checks.apiResults,
                  '- ' + checks.beforePublication,
                  '',
                ].join('\n');
            assert.deepEqual(body, {
              model,
              instructions,
              input: [{ role: 'user', content: [{ type: 'input_text', text: 'Spec request' }] }],
              store: false,
              stream: true,
              tools: [],
              ...(review && { reasoning: { effort: 'high' } }),
            });
            const created =
              'data: ' +
              JSON.stringify({
                type: 'response.created',
                response: { object: 'response', id: 'resp_fixture_1', model, status: 'in_progress' },
              }) +
              '\n\n';
            const completed =
              'data: ' +
              JSON.stringify({
                type: 'response.completed',
                response: {
                  object: 'response',
                  id: kind === 'different id' ? 'resp_other' : 'resp_fixture_1',
                  model,
                  status: 'completed',
                  usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 },
                  output: [
                    {
                      type: 'message',
                      role: 'assistant',
                      status: 'completed',
                      content: [{ type: 'output_text', text: 'Native answer' }],
                    },
                  ],
                },
              }) +
              '\n\n';
            if (['untyped', 'incomplete', 'different id', 'wrong type'].includes(kind))
              return new Response(
                Buffer.from(created + (kind === 'incomplete' ? '' : completed)),
                kind === 'wrong type' ? { headers: { 'content-type': 'application/json' } } : undefined,
              );
            return new Response(completed, { headers: { 'content-type': 'text/event-stream' } });
          },
        },
        prompt,
        effort,
      );
    },
  );
  return { root, dir, session, model, counters: () => ({ opens, closes, reads, inferences }) };
}

Then(
  'the subscription planner processes a {string} stream with result {string}',
  async (kind: string, result: string) => {
    const f = fixture(kind);
    try {
      const reply = f.session.answer(f.model, 'Spec request', 10);
      if (result === 'accepted') assert.equal((await reply).text, 'Native answer');
      else await assert.rejects(reply);
      assert.equal(f.counters().inferences, 1);
      const entry = JSON.parse(usageJournal('spec.json', f.root).read().toString('utf8'));
      assert.equal(entry.billing, 'subscription');
      assert.equal(entry.terminal, result === 'accepted' ? 'completed' : 'interrupted');
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  },
);

Then('the OpenAI planning host uses the admitted account and a private usage journal', async () => {
  const f = fixture('normal');
  try {
    assert.equal(f.session.account, 'openai-subscription');
    assert.equal(await f.session.ready(f.model), true);
    assert.deepEqual(f.counters(), { opens: 1, closes: 1, reads: 1, inferences: 0 });
    // The policy already admitted to this command cannot be replaced between preflight and inference.
    writeFileSync(
      join(f.dir, 'planning.json'),
      JSON.stringify({ models: ['changed'], bytes: 1, tokens: 1 }),
      { mode: 0o600 },
    );
    assert.equal(await f.session.ready('changed'), false);
    const reply = await f.session.answer(f.model, 'Spec request', 10);
    assert.equal(reply.text, 'Native answer');
    assert.equal(reply.session_id, 'resp_fixture_1');
    assert.deepEqual(f.counters(), { opens: 2, closes: 2, reads: 1, inferences: 1 });
    const text = usageJournal('spec.json', f.root).read().toString('utf8');
    assert.ok(text.endsWith('\n'));
    assert.equal(text.includes('fixture-host-only'), false);
    assert.equal(text.includes('Spec request'), false);
    const { at, ...record } = JSON.parse(text);
    assert.ok(Number.isFinite(Date.parse(at)));
    assert.deepEqual(record, {
      provider: 'openai',
      billing: 'subscription',
      route: '/v1/responses',
      model: f.model,
      terminal: 'completed',
      input_tokens: 4,
      output_tokens: 5,
    });
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

Then(
  'a native planning command refuses a changed {string} before opening another grant',
  async (identity: string) => {
    const f = fixture('normal');
    try {
      assert.equal(await f.session.ready(f.model), true);
      if (identity === 'host') {
        writeFileSync(join(f.dir, 'host-id'), 'urn:uuid:00000000-0000-4000-8000-000000000001');
      } else {
        writeFileSync(
          join(f.dir, 'registration.json'),
          JSON.stringify({
            issuer: 'https://auth.openai.com',
            client_id: identity === 'client' ? 'oaiapp_changed' : 'oaiapp_fixture',
            accountHash: (identity === 'account' ? 'b' : 'a').repeat(64),
          }),
        );
      }
      assert.equal(await f.session.ready(f.model), false);
      await assert.rejects(f.session.answer(f.model, 'Spec request', 10, 'high'), {
        message: 'OPENAI_ACCOUNT_CHANGED',
      });
      assert.deepEqual(f.counters(), { opens: 1, closes: 1, reads: 1, inferences: 0 });
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  },
);

Then('the OpenAI planning host refuses {string} without inference', async (kind: string) => {
  const f = fixture(kind);
  try {
    const model = kind === 'disallowed model' ? 'other' : f.model;
    assert.equal(await f.session.ready(model), false);
    const reasons: Record<string, string> = {
      'wrong mode': 'OPENAI_PLANNING_POLICY',
      'private review required': 'OPENAI_REVIEW_POLICY',
      'missing host': 'OPENAI_SIGN_IN_REQUIRED',
      'missing registration': 'OPENAI_SIGN_IN_REQUIRED',
      'disallowed model': 'SPEC_ROUTE_REFUSED',
    };
    if (reasons[kind])
      await assert.rejects(f.session.answer(model, 'Spec request', 10), { message: reasons[kind] });
    if (kind === 'missing model list')
      await assert.rejects(f.session.answer(model, 'Spec request', 10), { name: 'ZodError' });
    assert.equal(existsSync(join(f.dir, 'host-id')), kind !== 'missing host');
    assert.deepEqual(f.counters(), {
      opens: kind === 'no usable grant' ? 1 : 0,
      closes: kind === 'no usable grant' ? 1 : 0,
      reads: kind === 'no usable grant' ? 1 : 0,
      inferences: 0,
    });
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

Then('the native subscription preflight accepts only the bound grant: {string}', async (kind: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-plan-keyring-')));
  const host = {
    hostId: 'fixture',
    previous:
      kind === 'missing registration'
        ? undefined
        : {
            issuer: 'https://auth.openai.com' as const,
            client_id: 'oaiapp_fixture',
            accountHash: 'a'.repeat(64),
          },
    registered: () => assert.fail(),
  };
  const grant = {
    binding: {
      id: kind === 'wrong client' ? 'oaiapp_other' : 'oaiapp_fixture',
      subject: (kind === 'wrong account' ? 'b' : 'a').repeat(64),
      nonce: 'fixture',
      iat: 1,
    },
    access: 'fixture-access',
    refresh: 'fixture-refresh',
    idToken: 'fixture-id',
    expires: 1,
    scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
    verifiedModel: 'fixture-native-model',
  };
  let reads = 0;
  const session = storedAccount(
    host,
    'fixture-native-model',
    dir,
    () => ({
      getPassword: () => {
        reads++;
        if (kind === 'keyring unavailable') throw Error('unavailable');
        return kind === 'missing grant' ? null : kind === 'malformed grant' ? '{' : JSON.stringify(grant);
      },
      setPassword: () => assert.fail('readiness wrote a credential'),
      deletePassword: () => assert.fail('readiness revoked a credential'),
    }),
    async () => assert.fail('readiness made a network request'),
  );
  try {
    if (kind === 'closed') session.close();
    if (kind === 'closed') await assert.rejects(session.ready(), { name: 'AbortError' });
    else assert.equal(await session.ready(), kind === 'bound');
    assert.equal(reads, ['closed', 'missing registration'].includes(kind) ? 0 : 1);
  } finally {
    session.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('the native review account requires its own policy and retains native evidence', async () => {
  const f = fixture('review');
  try {
    const { dir, model } = f;
    assert.equal(await f.session.ready(model), true);
    const answer = await f.session.answer(model, 'Spec request', 10, 'high');
    assert.equal(answer.session_id, 'resp_fixture_1');
    assert.equal(answer.receipt.terminal, 'completed');
    assert.equal(answer.receipt.model, model);
    const text = usageJournal('ci-review.json', f.root).read().toString('utf8');
    assert.ok(text.endsWith('\n'));
    const journal = JSON.parse(text);
    assert.equal(journal.purpose, 'ci-review');
    const fresh = subscriptionReviewSession(f.root, () => {
      throw Error('account must not be opened');
    });
    rmSync(join(dir, 'ci-review.json'));
    assert.equal(await fresh.ready(model), false);
    await assert.rejects(fresh.answer(model, 'other', 10));
    assert.equal(f.counters().inferences, 1);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
