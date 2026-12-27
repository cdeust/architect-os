import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Then } from '@cucumber/cucumber';
import { storedAccount } from '../../src/sbx-keychain.js';
import { hostAccountSession } from '../../src/sbx-account.js';
import { catalogueCommand } from '../../src/subscription-catalogue.js';
const model = 'gpt-6.2-astra';
const registration = {
  issuer: 'https://auth.openai.com' as const,
  client_id: 'oaiapp_fixture',
  accountHash: createHash('sha256').update('subject').digest('hex'),
};
const id = 'urn:uuid:00000000-0000-4000-8000-000000000000';
Then('a subscription transaction refuses a malformed planning model before transport', () => {
  const host = { hostId: id, previous: registration, registered: () => assert.fail() };
  assert.throws(() => hostAccountSession(host, 'not a model', async () => assert.fail()), {
    name: 'ZodError',
  });
});

Then(
  'the installed subscription catalogue fixture {string} yields the required metadata only',
  async (kind: string) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-models-fixture-')));
    const saved = {
      binding: {
        id: registration.client_id,
        subject: kind === 'foreign identity' ? '0'.repeat(64) : registration.accountHash,
        iat: 1,
        nonce: 'nonce',
      },
      access: 'fixture-access',
      refresh: 'fixture-refresh',
      idToken: 'fixture-id',
      expires: Date.now() + 60000,
      scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
      verifiedModel: model,
    };
    let calls = 0;
    const controller = new AbortController();
    const session = storedAccount(
      {
        hostId: id,
        previous: registration,
        registered: () => assert.fail(),
        consentPage: () => assert.fail(),
      },
      model,
      dir,
      () => ({
        getPassword: () => (kind === 'missing grant' ? null : JSON.stringify(saved)),
        setPassword: () => assert.fail(),
        deletePassword: () => assert.fail(),
      }),
      async (url, init) => {
        calls++;
        assert.equal(url, 'https://api.openai.com/v1/models');
        assert.equal(init?.method, 'GET');
        assert.equal(init?.redirect, 'error');
        assert.equal(init?.cache, 'no-store');
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-access');
        if (kind === 'transport failure') return new Response(null, { status: 503 });
        if (kind === 'missing models') return Response.json({ models: {} });
        if (kind === 'cancelled') controller.abort();
        return Response.json({
          models: [
            null,
            { slug: 'gpt-6.2-sol', visibility: 'list', irrelevant: 'private-marker' },
            { slug: model, visibility: 'list' },
            { slug: model, visibility: 'list' },
            { slug: 'hidden-model', visibility: 'hidden' },
            ...(kind === 'invalid catalogue' ? [{ slug: 'bad model name', visibility: 'list' }] : []),
          ],
        });
      },
    );
    try {
      if (kind === 'visible models')
        assert.deepEqual(await session.catalogue(new AbortController().signal), [model, 'gpt-6.2-sol']);
      else if (kind === 'cancelled')
        await assert.rejects(session.catalogue(controller.signal), { name: 'AbortError' });
      else {
        const reasons: Record<string, string> = {
          'missing grant': 'SBX_SIGN_IN_REQUIRED',
          'foreign identity': 'SBX_ACCOUNT_IDENTITY',
          'transport failure': 'SBX_ACCOUNT_TRANSPORT',
          'invalid catalogue': 'SBX_ACCOUNT_MODEL',
          'missing models': 'SBX_ACCOUNT_MODEL',
        };
        assert.ok(reasons[kind]);
        await assert.rejects(session.catalogue(controller.signal), { message: reasons[kind] });
      }
      assert.equal(calls, ['foreign identity', 'missing grant'].includes(kind) ? 0 : 1);
    } finally {
      session.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
Then('the private catalogue command handles {string} without a new session', async (kind: string) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-catalogue-command-')));
  let stdout = '',
    stderr = '',
    opens = 0,
    closes = 0;
  try {
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    mkdirSync(join(root, 'state/sbx'), { mode: 0o700 });
    const hasHost = !['missing identity', 'missing host'].includes(kind);
    if (hasHost) writeFileSync(join(root, 'state/sbx/host-id'), id, { mode: 0o600 });
    if (!['missing identity', 'missing registration'].includes(kind))
      writeFileSync(join(root, 'state/sbx/registration.json'), JSON.stringify(registration), { mode: 0o600 });
    const faults: Record<string, unknown> = {
      'account refusal': Error('SBX_ACCOUNT_MODEL'),
      'foreign prefix': Error('fixture SBX_ACCOUNT_MODEL'),
      'private suffix': Error('SBX_ACCOUNT_MODEL fixture'),
      'unknown error': { message: 'SBX_ACCOUNT_MODEL' },
    };
    const result = await catalogueCommand(
      {
        argv: ['node', 'catalogue', kind === 'unsupported model' ? 'not-allowed' : model],
        env: { ARCHITECT_OS_RUNTIME_ROOT: root },
        stdout: {
          write: (s: string) => {
            stdout += s;
            return true;
          },
        },
        stderr: {
          write: (s: string) => {
            stderr += s;
            return true;
          },
        },
      },
      (host, chosen) => {
        opens++;
        assert.equal(host.previous?.client_id, registration.client_id);
        assert.equal(host.hostId, id);
        assert.equal(host.consentPage, undefined);
        if (kind === 'installed')
          assert.throws(() => host.registered(registration), { message: 'SBX_ACCOUNT_CHANGED' });
        assert.equal(chosen, model);
        return {
          catalogue: async () => {
            if (kind in faults) throw faults[kind];
            return [model, 'gpt-6.2-sol'];
          },
          close: () => {
            closes++;
          },
        };
      },
    );
    if (kind === 'installed') {
      assert.equal(result, 0);
      assert.equal(stdout.endsWith('\n'), true);
      assert.deepEqual(JSON.parse(stdout), {
        provider: 'openai',
        billing: 'subscription',
        models: [model, 'gpt-6.2-sol'],
        model_calls: 0,
      });
      assert.equal(stderr, '');
    } else {
      assert.equal(result, 2);
      assert.equal(stdout, '');
      const reason = kind.startsWith('missing ')
        ? 'SBX_SIGN_IN_REQUIRED'
        : kind === 'account refusal'
          ? 'SBX_ACCOUNT_MODEL'
          : 'SBX_CATALOGUE_REFUSED';
      assert.equal(stderr, 'architect-os subscription catalogue: ' + reason + '\n');
    }
    assert.equal(existsSync(join(root, 'state/sbx/host-id')), hasHost);
    assert.deepEqual([opens, closes], kind === 'installed' || kind in faults ? [1, 1] : [0, 0]);
    assert.ok(!stdout.includes('accountHash') && !stderr.includes('fixture'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

import { readFileSync } from 'node:fs';
import { parseStepPolicy } from '../../src/step-file.js';
import { promptRoutes } from '../../src/step-admission.js';
Then('the declared subscription Step names OpenAI for both build and review prompt routes', () => {
  const step = parseStepPolicy({
    build: { provider: 'openai', model, effort: 'medium', limitSeconds: 600 },
    reviews: [
      { name: 'acceptance', provider: 'openai', model: 'gpt-6.2-sol', effort: 'medium', limitSeconds: 600 },
    ],
  });
  const launcher = Object.fromEntries(
    ['code.json', 'review.json', 'prompts/build.md', 'prompts/review.md'].map((file) => [
      file,
      readFileSync(new URL('../../' + file, import.meta.url), 'utf8'),
    ]),
  );
  const routes = promptRoutes({ step, launcher });
  assert.deepEqual(
    routes.map((r) => [r.role, r.provider, r.model]),
    [
      ['build', 'openai', model],
      ['review:acceptance', 'openai', 'gpt-6.2-sol'],
    ],
  );
});
