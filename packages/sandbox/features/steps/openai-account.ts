import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import http, { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import events, { getEventListeners } from 'node:events';
import { mock } from 'node:test';
import { syncBuiltinESMExports } from 'node:module';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, SignJWT } from 'jose';
import { Then } from '@cucumber/cucumber';
import { hostAccountSession, type Registration } from '../../src/openai-account.js';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
Then(
  'the host subscription fixture completes {string} with {string}',
  async function (kind: string, outcome: string) {
    const issuer = 'https://auth.openai.com',
      client = 'oaiapp_fixture',
      model = ASTRA;
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const keys = createLocalJWKSet({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture' }] });
    let clock = Date.now(),
      nonce = '',
      redirect = '',
      challenge = '',
      catalogues = 0,
      posts = 0,
      callback: Promise<void> | undefined,
      callbackFailure: unknown;
    const saved: Registration[] = [];
    const savedGrants: SavedGrant[] = [];
    const keyRequests: AbortSignal[] = [];
    const isNew = ['new registration', 'missing callback client', 'cancelled catalogue'].includes(kind);
    const session = hostAccountSession(
      {
        hostId: 'urn:uuid:00000000-0000-4000-8000-000000000000',
        previous: isNew ? undefined : { issuer, client_id: client, accountHash: sha('person') },
        registered: (r) => void saved.push(r),
        consentPage: (origin) => {
          callback = (async () => {
            const page = await fetch(origin, { redirect: 'manual' });
            assert.equal(page.status, 303);
            const auth = new URL(page.headers.get('location')!);
            assert.equal(auth.origin, issuer);
            const p = auth.searchParams;
            assert.equal(p.get('client_id'), isNew ? 'dynamic_agent_client' : client);
            assert.equal(auth.pathname, '/api/accounts/authorize');
            assert.equal(p.get('ext_agent_host_id'), 'urn:uuid:00000000-0000-4000-8000-000000000000');
            assert.equal(p.get('agent_name_hint'), isNew ? 'Architect OS' : null);
            assert.equal(p.get('response_type'), 'code');
            assert.equal(p.get('id_token_hint'), kind === 'reauthorization' ? 'fixture-prior-id' : null);
            assert.equal(p.get('resource'), 'https://api.openai.com/v1');
            assert.deepEqual(p.get('scope')?.split(' '), [
              'openid',
              'profile',
              'email',
              'offline_access',
              'resource.invoke',
              'chatgpt.tokens.use.direct',
            ]);
            assert.equal(page.headers.get('cache-control'), 'no-store');
            assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
            assert.equal(
              page.headers.get('content-security-policy'),
              "default-src 'none'; frame-ancestors 'none'",
            );
            assert.equal(page.headers.get('location')?.includes('access_token='), false);
            nonce = p.get('nonce')!;
            assert.ok(nonce && p.get('state') && nonce !== p.get('state'));
            challenge = p.get('code_challenge')!;
            assert.equal(p.get('code_challenge_method'), 'S256');
            const url = new URL(p.get('redirect_uri')!);
            redirect = url.href;
            url.search = new URLSearchParams({
              code: 'fixture-code',
              state: p.get('state')!,
              client_id: client,
            }).toString();
            if (
              [
                'refused callback',
                'substituted client',
                'duplicate code',
                'missing callback client',
              ].includes(kind)
            ) {
              if (kind === 'missing callback client') url.searchParams.delete('client_id');
              if (kind === 'refused callback') url.searchParams.set('error', 'access_denied');
              if (kind === 'substituted client') url.searchParams.set('client_id', 'oaiapp_different');
              if (kind === 'duplicate code') url.searchParams.append('code', 'another');
              const denied = await fetch(url);
              assert.equal(denied.status, 403);
              assert.equal(await denied.text(), 'Authorization refused');
              return;
            }
            if (kind === 'returning') {
              assert.equal((await fetch(origin + 'unrelated')).status, 404);
              const rawStatus = (path: string, host: string) =>
                new Promise<number | undefined>((done, fail) => {
                  const req = httpRequest(
                    { hostname: '127.0.0.1', port: new URL(origin).port, path, headers: { host } },
                    (r) => {
                      r.resume();
                      done(r.statusCode);
                    },
                  );
                  req.on('error', fail);
                  req.end();
                });
              assert.equal(await rawStatus('/', 'alternate'), 400);
              assert.equal(await rawStatus('http://[', new URL(origin).host), 400);
              assert.equal(await rawStatus('http://example.invalid/path', new URL(origin).host), 400);
              assert.equal((await fetch(url, { method: 'POST' })).status, 400);
              url.searchParams.delete('client_id');
            }
            if (kind === 'foreign state' || kind === 'missing state') {
              url.searchParams.set('state', 'other');
              if (kind === 'missing state') url.searchParams.delete('state');
              assert.equal((await fetch(url)).status, 400);
              session.close();
              return;
            }
            const accepted = await fetch(url);
            assert.equal(accepted.status, 200);
            assert.equal(await accepted.text(), 'Callback received. You can close this tab.');
          })().catch((e) => {
            callbackFailure = e;
            session.close();
          });
        },
      },
      model,
      async (url, init) => {
        if (url === issuer + '/.well-known/jwks.json') {
          assert.equal(init?.method, 'GET');
          assert.equal(init?.redirect, 'manual');
          assert.ok(init?.signal);
          keyRequests.push(init.signal);
          return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture' }] });
        }
        if (url === issuer + '/api/accounts/oauth/token') {
          posts++;
          const form = init!.body as URLSearchParams;
          assert.equal(form.get('client_id'), client);
          assert.equal(init!.method, 'POST');
          assert.equal(init!.redirect, 'error');
          assert.equal(init!.cache, 'no-store');
          assert.equal(form.get('resource'), 'https://api.openai.com/v1');
          if (kind === 'unavailable issuer') return new Response(null, { status: 503 });
          if (kind === 'invalid JSON') return new Response('{');
          if (posts === 1) {
            assert.equal(form.get('grant_type'), 'authorization_code');
            assert.equal(form.get('code'), 'fixture-code');
            assert.equal(form.get('redirect_uri'), redirect);
            assert.equal(
              createHash('sha256').update(form.get('code_verifier')!).digest('base64url'),
              challenge,
            );
          } else {
            assert.equal(form.get('refresh_token'), 'fixture-' + (posts - 1));
            assert.equal(form.get('grant_type'), 'refresh_token');
            assert.equal(form.has('scope'), false);
          }
          const signature = new SignJWT({
            nonce:
              posts === 2 && kind === 'renewal with omitted claims'
                ? undefined
                : kind === 'wrong nonce' || (posts === 2 && kind === 'rotated nonce')
                  ? 'foreign'
                  : nonce,
            azp: kind === 'foreign azp' ? 'foreign' : client,
            auth_time:
              posts === 2 && kind === 'renewal with omitted claims'
                ? undefined
                : kind === 'invalid auth time'
                  ? 'invalid'
                  : kind === 'changed auth time' && posts === 2
                    ? 2
                    : 1,
          })
            .setIssuer(kind === 'wrong issuer' ? 'foreign' : issuer)
            .setAudience(
              kind === 'wrong audience'
                ? 'foreign'
                : kind === 'extra audience'
                  ? [client, 'extra']
                  : kind === 'single audience'
                    ? [client]
                    : client,
            )
            .setSubject(
              kind === 'wrong subject' || (posts === 2 && kind === 'rotated subject') ? 'other' : 'person',
            )
            .setIssuedAt(
              Math.floor(clock / 1000) -
                (posts === 2 ? (kind === 'old identity' ? 10 : kind === 'same issue time' ? 1 : 0) : 0),
            )
            .setProtectedHeader({ alg: 'RS256', kid: 'fixture' });
          if (kind !== 'missing expiry') signature.setExpirationTime(Math.floor(clock / 1000) + 30);
          const jwt = await signature.sign(privateKey);
          const segments = jwt.split('.');
          if (kind === 'invalid signature')
            segments[2] = (segments[2]![0] === 'a' ? 'b' : 'a') + segments[2]!.slice(1);
          const tokenReply = {
            token_type:
              kind === 'invalid token type prefix'
                ? 'Bbearer'
                : kind === 'invalid token type suffix'
                  ? 'bearer1'
                  : 'bearer',
            access_token:
              kind === 'invalid bearer prefix'
                ? '!access'
                : kind === 'invalid bearer suffix'
                  ? 'access!'
                  : 'access-' + posts,
            refresh_token: 'fixture-' + (kind === 'reused refresh' ? 1 : posts),
            expires_in: kind === 'unsafe expiry' ? Number.MAX_SAFE_INTEGER : 1,
            ...(posts === 1
              ? {
                  scope:
                    kind === 'no initial scope'
                      ? undefined
                      : kind === 'absent scope'
                        ? 'openid'
                        : kind === 'partial grant'
                          ? 'offline_access'
                          : kind === 'lost scope'
                            ? 'profile offline_access resource.invoke chatgpt.tokens.use.direct'
                            : 'offline_access resource.invoke chatgpt.tokens.use.direct',
                }
              : kind === 'lost scope'
                ? { scope: 'email offline_access resource.invoke chatgpt.tokens.use.direct' }
                : kind === 'expanded scope'
                  ? { scope: 'offline_access resource.invoke chatgpt.tokens.use.direct profile' }
                  : {}),
            id_token:
              kind === 'no identity' || (kind === 'renewal without ID token' && posts === 2)
                ? undefined
                : segments.join('.'),
          };
          const text = JSON.stringify(tokenReply);
          if (kind === 'long valid grant') return new Response(text.padEnd(4 * 1024 * 1024, ' '));
          if (kind === 'invalid UTF8 grant')
            return new Response(
              Buffer.concat([
                Buffer.from(text.slice(0, -1) + ',"extra":"'),
                Buffer.from([255]),
                Buffer.from('"}'),
              ]),
            );
          if (kind === 'HTTP failure with grant') return Response.json(tokenReply, { status: 500 });
          return Response.json(tokenReply);
        }
        assert.equal(url, 'https://api.openai.com/v1/models');
        catalogues++;
        assert.equal(init?.method, 'GET');
        assert.equal(init?.redirect, 'error');
        assert.equal(init?.cache, 'no-store');
        assert.deepEqual(init?.headers, { authorization: 'Bearer access-' + posts });
        if (kind === 'cancelled catalogue') session.close();
        return Response.json({
          models: [
            null,
            { slug: 'other', visibility: 'list' },
            {
              slug: kind === 'other model' ? 'other' : model,
              visibility: kind === 'hidden model' ? 'hidden' : 'list',
            },
          ],
        });
      },
      kind === 'returning' ? undefined : keys,
      () => clock,
      kind === 'reauthorization'
        ? {
            binding: { id: client, subject: sha('person'), iat: 1, nonce: 'prior' },
            access: 'fixture-prior',
            refresh: 'fixture-prior-refresh',
            idToken: 'fixture-prior-id',
            expires: 1,
            scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
          }
        : undefined,
      { saved: (g) => savedGrants.push(structuredClone(g)), revoked: () => assert.fail() },
    );
    const { signal } = new AbortController();
    try {
      const work = async () => {
        await session.signIn(signal);
        assert.equal(await session.access(signal), 'access-1');
        assert.equal(await session.access(signal), 'access-1');
        await assert.rejects(session.access(AbortSignal.abort()), { name: 'AbortError' });
        clock += 1000;
        if (kind === 'cancelled waiter') {
          const controller = new AbortController();
          const renewal = session.access(signal);
          const waiter = session.access(controller.signal);
          controller.abort();
          await assert.rejects(waiter, { name: 'AbortError' });
          assert.equal(await renewal, 'access-2');
          return;
        }
        assert.deepEqual(await Promise.all([session.access(signal), session.access(signal)]), [
          'access-2',
          'access-2',
        ]);
      };
      if (outcome === 'renewed') {
        await work();
        assert.equal(posts, 2);
        assert.equal(catalogues, 2);
        assert.deepEqual(
          savedGrants.map((g) => [g.access, g.verifiedModel]),
          [
            ['access-1', model],
            ['access-2', undefined],
            ['access-2', model],
          ],
        );
        if (kind === 'returning') {
          clock += 1000;
          assert.equal(await session.access(signal), 'access-3');
        }
        assert.deepEqual(
          saved,
          kind === 'new registration' ? [{ issuer, client_id: client, accountHash: sha('person') }] : [],
        );
      } else {
        const errors: Record<string, string> = {
          'foreign state': 'OPENAI_CONSENT_CANCELLED',
          'missing state': 'OPENAI_CONSENT_CANCELLED',
          'no initial scope': 'OPENAI_ACCOUNT_GRANT',
          'missing callback client': 'OPENAI_CONSENT_REFUSED',
          'refused callback': 'OPENAI_CONSENT_REFUSED',
          'substituted client': 'OPENAI_CONSENT_REFUSED',
          'duplicate code': 'OPENAI_CONSENT_REFUSED',
          'extra audience': 'OPENAI_ACCOUNT_IDENTITY',
          'foreign azp': 'OPENAI_ACCOUNT_IDENTITY',
          'invalid auth time': 'OPENAI_ACCOUNT_IDENTITY',
          'changed auth time': 'OPENAI_ACCOUNT_IDENTITY',
          'rotated nonce': 'OPENAI_ACCOUNT_IDENTITY',
          'old identity': 'OPENAI_ACCOUNT_IDENTITY',
          'no identity': 'OPENAI_ACCOUNT_IDENTITY',
          'wrong nonce': 'OPENAI_ACCOUNT_IDENTITY',
          'wrong subject': 'OPENAI_ACCOUNT_IDENTITY',
          'rotated subject': 'OPENAI_ACCOUNT_IDENTITY',
          'absent scope': 'OPENAI_ACCOUNT_GRANT',
          'reused refresh': 'OPENAI_ACCOUNT_GRANT',
          'expanded scope': 'OPENAI_ACCOUNT_GRANT',
          'unsafe expiry': 'OPENAI_ACCOUNT_GRANT',
          'other model': 'OPENAI_ACCOUNT_MODEL',
          'partial grant': 'OPENAI_ACCOUNT_GRANT',
          'lost scope': 'OPENAI_ACCOUNT_GRANT',
          'invalid UTF8 grant': 'OPENAI_ACCOUNT_BODY',
          'HTTP failure with grant': 'OPENAI_ACCOUNT_TRANSPORT',
          'hidden model': 'OPENAI_ACCOUNT_MODEL',
          'invalid JSON': 'OPENAI_ACCOUNT_BODY',
          'unavailable issuer': 'OPENAI_ACCOUNT_TRANSPORT',
        };
        await assert.rejects(work(), { message: errors[kind] ?? 'OPENAI_ACCOUNT_UNAVAILABLE' });
        assert.equal(saved.length, 0);
        if (kind === 'wrong nonce') assert.equal(catalogues, 0);
        await assert.rejects(session.access(signal), { name: 'AbortError' });
      }
      await callback;
      if (callbackFailure) throw callbackFailure;
    } finally {
      session.close();
    }
    if (kind === 'returning') assert.ok(keyRequests.length > 0 && keyRequests.every((s) => s.aborted));
    await assert.rejects(session.access(signal), { name: 'AbortError' });
  },
);

import {
  mkdtempSync,
  mkdirSync,
  chmodSync,
  linkSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  statSync,
} from 'node:fs';
import fs from 'node:fs';
import os, { tmpdir } from 'node:os';
import { accountHome } from '../../src/account-home.js';
import { join } from 'node:path';
import { accountHost, signInCommand } from '../../src/host-settings.js';
import { buildOpenAIStep } from '../../src/openai-step.js';
import { PKG } from '../../src/code-tool.js';
import { measureSession } from '../../src/measure.js';
Then(
  'the OpenAI Step host uses {string} and opens the fixture account {int} times',
  async function (kind: string, expected: number) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'openai-host-'))),
      work = join(root, 'work'),
      reg = {
        issuer: 'https://auth.openai.com' as const,
        client_id: 'oaiapp_fixture',
        accountHash: 'b'.repeat(64),
      };
    const state = join(root, 'state/openai'),
      snapshot = join(root, 'snapshot'),
      limits = join(state, 'limits.json');
    const settings = { requests: 2, tokens: 7, bytes: 4096 },
      model = ASTRA;
    const preset = 'urn:uuid:fdc4017f-80d8-482b-a4a8-ca52699a2b13';
    let sessions = 0,
      closed = 0,
      launched = 0;
    const receipt = { model, request: 1, terminal: 'completed' as const, inputTokens: 4, outputTokens: 3 };
    const interrupted = {
      model,
      request: 1,
      terminal: 'interrupted' as const,
      inputTokens: null,
      outputTokens: null,
    };
    const result = {
      provider: 'openai' as const,
      backend: 'docker' as const,
      client: { version: 'fixture', sha256: 'c'.repeat(64) },
      receipts: [receipt],
      exitCode: 0,
      stopped: false,
      measure: measureSession(''),
    };
    const spies: { mock: { restore(): void } }[] = [];
    try {
      for (const path of [state, join(snapshot, 'docker'), work])
        mkdirSync(path, { recursive: true, mode: 0o700 });
      const pin = JSON.parse(readFileSync(join(PKG, 'docker/isolation.json'), 'utf8'));
      writeFileSync(
        join(snapshot, 'docker/isolation.json'),
        JSON.stringify(kind === 'broken pin' ? {} : pin),
        {
          mode: 0o400,
        },
      );
      if (kind !== 'new installation')
        writeFileSync(
          join(state, 'host-id'),
          kind === 'invalid host prefix'
            ? '!' + preset
            : kind === 'invalid host suffix'
              ? preset + '!'
              : kind === 'padded host'
                ? preset + '\n'
                : kind === 'invalid host id'
                  ? 'invalid'
                  : preset,
          {
            mode: 0o600,
          },
        );
      if (kind !== 'new installation')
        writeFileSync(
          join(state, 'registration.json'),
          kind === 'invalid registration' ? '' : JSON.stringify(reg),
          { mode: 0o600 },
        );
      if (kind === 'public registration')
        writeFileSync(join(state, 'registration.json'), JSON.stringify(reg), { mode: 0o644 });
      if (kind === 'public registration') chmodSync(join(state, 'registration.json'), 0o644);
      if (kind.startsWith('invalid stored ')) {
        const r = { ...reg };
        if (kind.includes('client'))
          r.client_id = kind.endsWith('prefix') ? '!' + r.client_id : r.client_id + '!';
        else r.accountHash = kind.endsWith('prefix') ? '!' + r.accountHash : r.accountHash + '!';
        writeFileSync(join(state, 'registration.json'), JSON.stringify(r), { mode: 0o600 });
      }
      if (kind === 'linked limits') symlinkSync(join(state, 'host-id'), limits);
      else if (kind !== 'missing limits')
        writeFileSync(
          limits,
          kind === 'large limits'
            ? ' '.repeat(1048577)
            : kind === 'invalid limits'
              ? 'invalid-payload-marker'
              : JSON.stringify({
                  ...settings,
                  tokens:
                    kind === 'zero tokens'
                      ? 0
                      : kind === 'measure tokens only'
                        ? 'measure-only'
                        : kind === 'missing token policy'
                          ? undefined
                          : kind === 'unknown token policy'
                            ? 'unlimited'
                            : 7,
                }),
          { mode: 0o600 },
        );
      if (kind === 'hardlinked limits') linkSync(limits, join(root, 'other'));
      if (kind === 'public limits') chmodSync(limits, 0o644);
      const request = {
        config: { provider: 'openai' as const, model, effort: 'medium' as const, limitSeconds: 30 },
        worktree: work,
        systemPrompt: 'p',
        brief: 'b',
        maxBytes: 65536,
        onOutput: () => {},
      };
      const write = mock.method(fs, 'writeFileSync');
      spies.push(write);
      syncBuiltinESMExports();
      const run = () =>
        buildOpenAIStep(
          request,
          snapshot,
          kind === 'writable launcher' ? work : kind === 'sibling launcher' ? snapshot : root,
          root,
          (host, which) => {
            sessions++;
            assert.equal(which, model);
            assert.equal(host.hostId, preset);
            assert.equal(host.hostId, readFileSync(join(state, 'host-id'), 'utf8').trim());
            assert.equal(statSync(join(state, 'host-id')).mode & 0o777, 0o600);
            assert.deepEqual(host.previous, reg);
            return {
              ready: async () => kind !== 'grant unavailable',
              access: async () => {
                if (kind === 'temporary account transport') throw Error('OPENAI_ACCOUNT_TRANSPORT');
                if (kind === 'non-error refusal') throw { message: 'OPENAI_SIGN_IN_REQUIRED' };
                if (kind === 'sign-in required') throw Error('OPENAI_SIGN_IN_REQUIRED');
                assert.equal(host.consentPage, undefined);
                assert.throws(() => host.registered(reg), { message: 'OPENAI_ACCOUNT_CHANGED' });
                return 'test';
              },
              close: () => {
                closed++;
              },
            };
          },
          kind === 'default builder'
            ? undefined
            : (settings) => ({
                build: async (received) => {
                  launched++;
                  assert.equal(received, request);
                  assert.deepEqual(settings.docker.policy, pin);
                  assert.deepEqual(
                    settings.budget,
                    kind === 'measure tokens only'
                      ? { requests: 2, bytes: 4096 }
                      : { requests: 2, tokens: 7, bytes: 4096 },
                  );
                  assert.equal(settings.docker.archive, join(root, 'cache/openai', pin.archive));
                  assert.equal(settings.docker.guest, join(snapshot, 'docker/codex-guest.py'));
                  if (['temporary account transport', 'non-error refusal'].includes(kind)) {
                    await assert.rejects(settings.access(new AbortController().signal));
                    return result;
                  }
                  if (kind === 'sign-in required') {
                    await assert.rejects(settings.access(new AbortController().signal), {
                      message: 'OPENAI_SIGN_IN_REQUIRED',
                    });
                    settings.record(interrupted, { stage: 'account' });
                    return result;
                  }
                  assert.equal(await settings.access(new AbortController().signal), 'test');
                  if (kind === 'refused builder') throw Error('FIXTURE_BUILD');
                  settings.record(receipt);
                  return result;
                },
              }),
          kind === 'native backend mismatch' ? ('unknown' as 'docker') : undefined,
        );
      if (
        ['existing registration', 'sibling launcher', 'padded host', 'measure tokens only'].includes(kind)
      ) {
        assert.equal(await run(), result);
        assert.deepEqual(JSON.parse(readFileSync(join(state, 'registration.json'), 'utf8')), reg);
        assert.equal(readFileSync(join(state, 'usage.jsonl'), 'utf8'), JSON.stringify(receipt) + '\n');
      } else if (kind === 'new installation')
        await assert.rejects(run(), { message: 'OPENAI_SIGN_IN_REQUIRED' });
      else if (kind === 'grant unavailable')
        await assert.rejects(run(), { message: 'OPENAI_ACCOUNT_UNAVAILABLE' });
      else if (['temporary account transport', 'non-error refusal'].includes(kind))
        assert.equal(await run(), result);
      else if (kind === 'sign-in required') {
        await assert.rejects(run(), { message: 'OPENAI_SIGN_IN_REQUIRED' });
        assert.deepEqual(JSON.parse(readFileSync(join(state, 'usage.jsonl'), 'utf8')), {
          ...interrupted,
          failure: { stage: 'account' },
        });
      } else if (kind === 'refused builder') await assert.rejects(run(), { message: 'FIXTURE_BUILD' });
      else if (kind === 'default builder') await assert.rejects(run(), { code: 'ENOENT' });
      else if (kind === 'public registration' || kind === 'public limits')
        await assert.rejects(run(), { message: 'OPENAI_HOST_SETTING' });
      else if (kind === 'writable launcher')
        await assert.rejects(run(), { message: 'OPENAI_SEPARATE_LAUNCHER_REQUIRED' });
      else if (kind === 'native backend mismatch')
        await assert.rejects(run(), { message: 'OPENAI_BACKEND_NOT_ADMITTED' });
      else if (kind === 'invalid limits' || kind === 'invalid registration')
        await assert.rejects(run(), { message: 'OPENAI_INVALID_SETTING' });
      else await assert.rejects(run());
      for (const {
        arguments: [file],
      } of write.mock.calls)
        if (typeof file === 'string' && file.startsWith(state + '/'))
          assert.doesNotMatch(file, /\/(host-id|registration\.json)(\.|$)/);
      if (kind === 'new installation') {
        assert.equal(fs.existsSync(join(state, 'host-id')), false);
        assert.equal(fs.existsSync(join(state, 'registration.json')), false);
      }
      assert.deepEqual(
        [sessions, closed, launched],
        [expected, expected, ['default builder', 'grant unavailable'].includes(kind) ? 0 : expected],
      );
    } finally {
      for (const spy of spies) spy.mock.restore();
      syncBuiltinESMExports();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

Then('only explicit setup may publish the first registration for {string}', async function (kind: string) {
  const state = realpathSync(mkdtempSync(join(tmpdir(), 'account-setup-')));
  const registration = {
    issuer: 'https://auth.openai.com' as const,
    client_id: 'oaiapp_fixture',
    accountHash: 'b'.repeat(64),
  };
  const write = mock.method(fs, 'writeFileSync');
  const failure =
    kind === 'failed publication'
      ? mock.method(fs, 'renameSync', () => {
          throw Object.assign(Error('publication refused'), { code: 'EACCES' });
        })
      : undefined;
  syncBuiltinESMExports();
  try {
    if (failure) {
      await assert.rejects(accountHost(state), { code: 'EACCES' });
      assert.equal(fs.existsSync(join(state, 'host-id')), false);
    } else {
      const first = await accountHost(state);
      const other = await accountHost(state);
      assert.equal(first.hostId, other.hostId);
      assert.match(first.hostId, /^urn:uuid:[0-9a-f-]{36}$/);
      assert.equal(first.previous, undefined);
      await first.registered(registration);
      const conflict =
        kind === 'concurrent different client'
          ? { ...registration, client_id: 'oaiapp_other' }
          : { ...registration, accountHash: 'a'.repeat(64) };
      await assert.rejects(async () => other.registered(conflict), { message: 'OPENAI_ACCOUNT_CHANGED' });
      assert.deepEqual((await accountHost(state)).previous, registration);
    }
    const writes = write.mock.calls.filter(
      ({ arguments: [file] }) => typeof file === 'string' && file.startsWith(state + '/'),
    );
    assert.equal(writes.length, failure ? 1 : 2);
    for (const {
      arguments: [file, , options],
    } of writes) {
      assert.match(String(file), /\/(host-id|registration\.json)\.next$/);
      assert.deepEqual(options, { mode: 0o600, flag: 'wx', flush: true });
      assert.equal(fs.existsSync(String(file)), !!failure);
    }
  } finally {
    write.mock.restore();
    failure?.mock.restore();
    syncBuiltinESMExports();
    rmSync(state, { recursive: true, force: true });
  }
});

Then(
  'the consent listener releases its bind, callbacks and connections after {string}',
  async function (kind: string) {
    const server = new http.Server();
    const create = mock.method(
      http,
      'createServer',
      (listener: (req: IncomingMessage, res: ServerResponse) => void) => server.on('request', listener),
    );
    const wait = mock.method(events, 'once');
    syncBuiltinESMExports();
    const listen = mock.method(server, 'listen', (port: number, host: string) => {
      assert.deepEqual([port, host], [0, '127.0.0.1']);
      queueMicrotask(() => server.emit('listening'));
      return server;
    });
    const address = mock.method(server, 'address', () => ({
      port: 1234,
      family: 'IPv4',
      address: kind === 'foreign bind' ? '0.0.0.0' : '127.0.0.1',
    }));
    const close = mock.method(server, 'close', () => server);
    const connections = mock.method(server, 'closeAllConnections', () => {});
    let notices = 0;
    function request(path: string) {
      let status = 200,
        location = '';
      const response = {
        setHeader() {},
        writeHead(code: number, headers?: { location?: string }) {
          status = code;
          location = headers?.location ?? '';
          return this;
        },
        end() {},
      };
      server.emit('request', { method: 'GET', url: path, headers: { host: '127.0.0.1:1234' } }, response);
      return { status, location };
    }
    const session = hostAccountSession(
      {
        hostId: 'fixture',
        registered: () => assert.fail(),
        consentPage: () => {
          notices++;
          const auth = new URL(request('/').location);
          const params = new URLSearchParams({
            state: auth.searchParams.get('state')!,
            code: 'code',
            client_id: 'oaiapp_fixture',
          });
          const path = '/auth/callback?' + params;
          assert.equal(request(path).status, 200);
          assert.equal(request(path).status, 400);
        },
      },
      ASTRA,
      async () => {
        const signal = wait.mock.calls.find((c) => Object.is(c.arguments[0], server))?.arguments[2]?.signal;
        assert.ok(signal);
        assert.equal(getEventListeners(signal, 'abort').length, 0);
        return new Response(null, { status: 503 });
      },
    );
    try {
      await assert.rejects(session.signIn(new AbortController().signal), {
        message: kind === 'foreign bind' ? 'OPENAI_CALLBACK' : 'OPENAI_ACCOUNT_TRANSPORT',
      });
      assert.equal(notices, kind === 'foreign bind' ? 0 : 1);
      assert.deepEqual(
        [listen, address, close, connections].map((f) => f.mock.callCount()),
        [1, 1, 1, 1],
      );
      const bindSignal = wait.mock.calls.find((c) => Object.is(c.arguments[0], server))?.arguments[2]?.signal;
      assert.ok(bindSignal);
      assert.equal(getEventListeners(bindSignal, 'abort').length, 0);
    } finally {
      session.close();
      for (const spy of [create, wait, listen, address, close, connections]) spy.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

import { keychainEntry, storedAccount } from '../../src/openai-keychain.js';
import { savedGrantSchema, type SavedGrant } from '../../src/openai-account.js';

Then(
  'a private host requesting an explicit {string} replacement keeps silent access closed',
  async function (kind: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'grant-repair-')));
    const issuer = 'https://auth.openai.com',
      client = 'oaiapp_fixture',
      model = ASTRA;
    const previous = { issuer, client_id: client, accountHash: sha('fixture') } as const;
    const prior = JSON.stringify({
      binding: {
        id: client,
        subject: kind === 'wrong prior' ? sha('other') : previous.accountHash,
        nonce: 'prior',
        iat: 1,
      },
      access: 'old',
      refresh: 'old-refresh',
      idToken: kind === 'malformed prior' ? '' : 'prior-id',
      expires: Number.MAX_SAFE_INTEGER,
      scope: 'openid profile',
      verifiedModel: model,
    });
    let saved = prior,
      nonce = '',
      pending: Promise<void> | undefined;
    const events: string[] = [];
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const scope = 'offline_access resource.invoke chatgpt.tokens.use.direct';
    const account = storedAccount(
      {
        hostId: 'urn:uuid:00000000-0000-4000-8000-000000000000',
        previous,
        registered: () => assert.fail('new registration'),
        consentPage: (origin) => {
          events.push('consent');
          pending = (async () => {
            const page = await fetch(origin, { redirect: 'manual' });
            const p = new URL(page.headers.get('location')!).searchParams;
            assert.equal(p.get('client_id'), client);
            assert.equal(p.get('id_token_hint'), 'prior-id');
            nonce = p.get('nonce')!;
            const callback = new URL(p.get('redirect_uri')!);
            assert.equal(callback.hostname, '127.0.0.1');
            callback.search = new URLSearchParams({ code: 'fixture', state: p.get('state')! }).toString();
            const result = await fetch(callback, { redirect: 'error' });
            assert.equal(result.status, 200);
          })();
        },
      },
      model,
      dir,
      () => ({
        getPassword: () => saved,
        setPassword: (value) => {
          events.push('saved');
          saved = value;
        },
        deletePassword: () => assert.fail('unexpected deletion'),
      }),
      async (url, options) => {
        if (url === issuer + '/api/accounts/oauth/token') {
          const body = options!.body as URLSearchParams;
          assert.equal(body.get('client_id'), client);
          assert.equal(body.get('grant_type'), 'authorization_code');
          assert.equal(body.has('refresh_token'), false);
          events.push('code');
          const jwt = await new SignJWT({ nonce })
            .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
            .setIssuer(issuer)
            .setAudience(client)
            .setSubject(kind === 'changed subject' ? 'other' : 'fixture')
            .setIssuedAt()
            .setExpirationTime('60s')
            .sign(privateKey);
          return Response.json({
            token_type: 'Bearer',
            access_token: 'new',
            refresh_token: 'new-refresh',
            expires_in: 3600,
            id_token: jwt,
            scope: kind === 'missing scope' ? 'openid' : scope,
          });
        }
        if (String(url) === issuer + '/.well-known/jwks.json') {
          events.push('identity');
          return Response.json({
            keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256' }],
          });
        }
        assert.equal(url, 'https://api.openai.com/v1/models');
        assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer new');
        events.push('catalogue');
        return Response.json({ models: [{ slug: model, visibility: 'list' }] });
      },
    );
    const { signal } = new AbortController();
    try {
      const refused = {
        message:
          kind === 'malformed prior'
            ? 'OPENAI_KEYCHAIN_UNAVAILABLE'
            : kind === 'wrong prior'
              ? 'OPENAI_ACCOUNT_IDENTITY'
              : 'OPENAI_SIGN_IN_REQUIRED',
      };
      assert.equal(await account.ready(), false);
      await assert.rejects(account.access(signal), refused);
      await assert.rejects(account.catalogue(), refused);
      assert.deepEqual(events, []);
      assert.equal(saved, prior);
      if (kind === 'same account') {
        await account.signIn(signal);
        assert.deepEqual(events, ['consent', 'code', 'identity', 'catalogue', 'saved']);
        assert.equal(JSON.parse(saved).scope, scope);
        assert.equal(await account.ready(), true);
        assert.equal(await account.access(signal), 'new');
      } else {
        await assert.rejects(account.signIn(signal), {
          message:
            kind === 'missing scope'
              ? 'OPENAI_ACCOUNT_GRANT'
              : kind === 'malformed prior'
                ? refused.message
                : 'OPENAI_ACCOUNT_IDENTITY',
        });
        assert.deepEqual(
          events,
          kind === 'missing scope'
            ? ['consent', 'code']
            : kind === 'changed subject'
              ? ['consent', 'code', 'identity']
              : [],
        );
        assert.equal(saved, prior);
      }
      await pending;
    } finally {
      account.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then(
  'the host credential store handles {string} without a consent or token disclosure',
  async function (kind: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rotation-')));
    const reg = {
      issuer: 'https://auth.openai.com' as const,
      client_id: 'oaiapp_fixture',
      accountHash: sha('fixture'),
    };
    const host = {
      hostId: 'fixture',
      previous: reg,
      registered: () => assert.fail(),
      consentPage: () => assert.fail('interactive Step'),
    };
    const initial: SavedGrant = {
      binding: { id: reg.client_id, subject: reg.accountHash, iat: 1, nonce: 'n' },
      access: 'fixture-access',
      refresh: 'fixture-refresh',
      idToken: 'fixture-id',
      expires: 1,
      scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
      verifiedModel: ASTRA,
    };
    initial.binding.nonce = 'fixture-nonce';
    if (kind === 'unregistered identity') delete (host as Partial<typeof host>).previous;
    if (kind === 'other identity') initial.binding.subject = sha('different');
    if (kind === 'other client') initial.binding.id = 'oaiapp_other';
    if (kind === 'expired partial grant') initial.scope = 'offline_access chatgpt.tokens.use.direct';
    if (kind === 'expired lookalike grant') initial.scope += '.extra';
    if (kind === 'malformed scope') initial.scope = '';
    if (kind === 'next model' || kind === 'no persistence hook') {
      initial.expires = Date.now() + 60000;
      initial.verifiedModel = SOL;
    }
    if (kind === 'retired model') {
      initial.expires = Date.now() + 60000;
      // The account of 2026-12-30 was verified under this name, which has left the admitted models since.
      initial.verifiedModel = 'gpt-6.2-astra';
    }
    let secret: string | null =
      kind === 'missing grant'
        ? null
        : kind === 'corrupt secret'
          ? 'private-marker'
          : JSON.stringify(initial);
    let reads = 0,
      posts = 0,
      models = 0,
      deleted = 0;
    const acrossProcesses = kind === 'refresh across processes';
    const shared = join(dir, 'fixture.json');
    const storage = () => ({
      getPassword: () => {
        reads++;
        if (kind === 'locked store') throw Error('private-marker');
        return acrossProcesses ? readFileSync(shared, 'utf8') : secret;
      },
      setPassword: (value: string) => {
        secret = value;
        if (acrossProcesses) writeFileSync(shared, value);
      },
      deletePassword: () => {
        deleted++;
        secret = null;
        return true;
      },
    });
    let signalStarted!: () => void, signalReleased!: () => void;
    const started = new Promise<void>((r) => {
      signalStarted = r;
    });
    const released = new Promise<void>((r) => {
      signalReleased = r;
    });
    const seenSignals: AbortSignal[] = [];
    const io: typeof fetch = async (url, init) => {
      seenSignals.push(init!.signal!);
      if (String(url).endsWith('/oauth/token')) {
        posts++;
        assert.equal((init!.body as URLSearchParams).get('refresh_token'), 'fixture-refresh');
        signalStarted();
        if (acrossProcesses || ['concurrent refresh', 'closed waiter'].includes(kind)) await released;
        if (kind === 'unreachable provider') throw Error('private-marker');
        if (kind === 'revoked 401') return Response.json({ error: 'invalid_grant' }, { status: 401 });
        if (kind === 'revoked without store')
          return Response.json({ error: 'invalid_grant' }, { status: 400 });
        if (kind === 'unrelated nested error')
          return Response.json({ error: { code: 'retry' } }, { status: 401 });
        if (kind === 'unrelated grant error') return Response.json({ error: 'other' }, { status: 400 });
        if (kind.startsWith('revocation '))
          return Response.json({ error: { code: kind.slice(11) } }, { status: 401 });
        if (kind === 'revoked session') return Response.json({ error: 'invalid_grant' }, { status: 400 });
        if (kind === 'temporary failure') return new Response(null, { status: 503 });
        return Response.json({
          token_type: 'bearer',
          access_token: 'rotated',
          refresh_token: 'replacement',
          expires_in: 3600,
        });
      }
      models++;
      assert.equal(url, 'https://api.openai.com/v1/models');
      if (kind === 'catalogue interruption' && models === 1) return new Response(null, { status: 503 });
      return Response.json({ models: [{ slug: ASTRA, visibility: 'list' }] });
    };
    const open = () => storedAccount(host, ASTRA, dir, storage, io);
    const first = open(),
      second = open(),
      signal = new AbortController().signal;
    try {
      if (kind === 'unsafe lock') symlinkSync(join(dir, 'missing'), join(dir, 'rotation.lock'));
      if (['expired partial grant', 'expired lookalike grant', 'malformed scope'].includes(kind)) {
        const refused = {
          message: kind === 'malformed scope' ? 'OPENAI_KEYCHAIN_UNAVAILABLE' : 'OPENAI_SIGN_IN_REQUIRED',
        };
        assert.equal(await first.ready(), false);
        await assert.rejects(first.access(signal), refused);
        await assert.rejects(second.catalogue(), refused);
        assert.deepEqual([reads, posts, models, deleted], [3, 0, 0, 0]);
        assert.equal(secret, JSON.stringify(initial));
        return;
      }
      if (['revoked without store', 'no persistence hook', 'unpersisted renewal'].includes(kind)) {
        const account = hostAccountSession(host, ASTRA, io, undefined, Date.now, initial);
        try {
          if (kind === 'no persistence hook') assert.equal(await account.access(signal), 'fixture-access');
          else if (kind === 'unpersisted renewal') assert.equal(await account.access(signal), 'rotated');
          else await assert.rejects(account.access(signal), { message: 'OPENAI_SIGN_IN_REQUIRED' });
        } finally {
          account.close();
        }
        return;
      }
      if (acrossProcesses) writeFileSync(shared, secret!, { flag: 'wx', mode: 0o600 });
      const work = first.access(signal);
      if (acrossProcesses) {
        await Promise.race([started, work.then(() => assert.fail('refresh missing'))]);
        const peer = fork(join(PKG, 'features/rotation-waiter.ts'), [dir], {
          execArgv: ['--import', 'tsx'],
          timeout: 15_000,
        });
        const exited = events.once(peer, 'exit');
        try {
          // Keep the first exchange in flight until the other process has tried to acquire the lock.
          const [event] = await Promise.race([events.once(peer, 'message'), exited]);
          assert.equal(event, 'waiting');
        } finally {
          signalReleased();
          await Promise.allSettled([work, exited]);
        }
        assert.equal(await work, 'rotated');
        assert.deepEqual(await exited, [0, null]);
        assert.deepEqual([reads, posts, models], [1, 1, 1]);
        assert.equal(JSON.parse(readFileSync(shared, 'utf8')).refresh, 'replacement');
        fs.unlinkSync(shared);
      } else if (kind === 'concurrent refresh' || kind === 'closed waiter') {
        await started;
        const waiter = second.access(signal);
        if (kind === 'closed waiter') {
          second.close();
          await assert.rejects(waiter, { name: 'AbortError' });
        }
        signalReleased();
        assert.equal(await work, 'rotated');
        if (kind === 'concurrent refresh') assert.equal(await waiter, 'rotated');
        assert.equal(posts, 1);
        assert.equal(models, 1);
      } else if (kind === 'next model' || kind === 'retired model') {
        assert.equal(await work, 'fixture-access');
        assert.equal(models, 1);
        assert.equal(posts, 0);
      } else {
        const errors: Record<string, string> = {
          'unsafe lock': 'OPENAI_ACCOUNT_LOCK',
          'missing grant': 'OPENAI_SIGN_IN_REQUIRED',
          'corrupt secret': 'OPENAI_KEYCHAIN_UNAVAILABLE',
          'locked store': 'OPENAI_KEYCHAIN_UNAVAILABLE',
          'unregistered identity': 'OPENAI_ACCOUNT_IDENTITY',
          'unreachable provider': 'OPENAI_ACCOUNT_UNAVAILABLE',
          'revoked 401': 'OPENAI_SIGN_IN_REQUIRED',
          'unrelated grant error': 'OPENAI_ACCOUNT_TRANSPORT',
          'unrelated nested error': 'OPENAI_ACCOUNT_TRANSPORT',
          'revoked session': 'OPENAI_SIGN_IN_REQUIRED',
          'temporary failure': 'OPENAI_ACCOUNT_TRANSPORT',
          'catalogue interruption': 'OPENAI_ACCOUNT_TRANSPORT',
          'other client': 'OPENAI_ACCOUNT_IDENTITY',
          'other identity': 'OPENAI_ACCOUNT_IDENTITY',
        };
        await assert.rejects(work, {
          message: kind.startsWith('revocation ') ? 'OPENAI_SIGN_IN_REQUIRED' : errors[kind],
        });
        if (kind === 'revoked session' || kind.startsWith('revocation ')) {
          assert.equal(deleted, 1);
          await assert.rejects(second.access(signal), { message: 'OPENAI_SIGN_IN_REQUIRED' });
          assert.equal(posts, 1);
        }
        if (kind === 'catalogue interruption') {
          assert.equal(await second.access(signal), 'rotated');
          assert.equal(posts, 1);
          assert.equal(models, 2);
        }
        if (kind === 'temporary failure') assert.deepEqual(JSON.parse(secret!), initial);
        if (kind === 'unsafe lock') assert.equal(reads, 0);
      }
      if (kind === 'concurrent refresh' || kind === 'catalogue interruption') {
        const saved = JSON.parse(secret!);
        assert.equal(saved.refresh, 'replacement');
        assert.equal(saved.verifiedModel, ASTRA);
      }
      assert.ok(seenSignals.every((signal) => signal.aborted));
      if (kind !== 'unsafe lock') {
        assert.deepEqual(fs.readdirSync(dir), ['rotation.lock']);
        assert.ok(!readFileSync(join(dir, 'rotation.lock')).includes(Buffer.from('fixture')));
      }
    } finally {
      signalReleased();
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import timers from 'node:timers/promises';

const [ASTRA, SOL] = codexModels;
Then('the OS credential entry uses the installation identity and the required Linux service', function () {
  const binding = createRequire(import.meta.url)('@napi-rs/keyring');
  const calls: unknown[][] = [];
  const original = binding.Entry;
  const saved = process.env.HOME;
  const native = accountHome();
  let system = 'linux';
  const platform = mock.method(os, 'platform', () => system);
  syncBuiltinESMExports();
  const seen: unknown[] = [];
  class FakeEntry {
    constructor(...args: unknown[]) {
      calls.push(args);
    }
    getPassword() {
      seen.push(['get', process.env.HOME]);
      return 'synthetic';
    }
    setPassword(value: string) {
      seen.push(['set', process.env.HOME, value]);
    }
    deletePassword() {
      seen.push(['delete', process.env.HOME]);
      throw Error('locked');
    }
  }
  binding.Entry = FakeEntry;
  try {
    process.env.HOME = '/isolated';
    assert.ok(keychainEntry('fixture-installation') instanceof FakeEntry);
    system = 'darwin';
    const item = keychainEntry('fixture-mac');
    assert.equal(process.env.HOME, '/isolated');
    assert.equal(item.getPassword(), 'synthetic');
    assert.equal(process.env.HOME, '/isolated');
    item.setPassword('rotation');
    assert.equal(process.env.HOME, '/isolated');
    delete process.env.HOME;
    assert.throws(() => item.deletePassword(), /locked/);
    assert.equal(process.env.HOME, undefined);
    assert.deepEqual(seen, [
      ['get', native],
      ['set', native, 'rotation'],
      ['delete', native],
    ]);
    assert.deepEqual(calls, [
      ['architect-os.siwc', 'fixture-installation', { linux: { store: 'secret-service' } }],
      ['architect-os.siwc', 'fixture-mac', { linux: { store: 'secret-service' } }],
    ]);
  } finally {
    if (saved === undefined) delete process.env.HOME;
    else process.env.HOME = saved;
    platform.mock.restore();
    syncBuiltinESMExports();
    binding.Entry = original;
  }
});
Then('only a complete bearer and a nonempty nonce enter the stored grant', function () {
  const binding = { id: 'oaiapp_fixture', subject: sha('fixture'), nonce: 'long-nonce', iat: 1 };
  const grant = { binding, access: 'abc~1==', refresh: 'refresh', idToken: 'id', expires: 1, scope: 'scope' };
  assert.deepEqual(savedGrantSchema.parse(grant), grant);
  const pending = { ...grant, pendingIdentity: { token: 'id-to-check', received: 0 } };
  assert.deepEqual(savedGrantSchema.parse(pending), pending);
  assert.equal(savedGrantSchema.safeParse({ ...pending, verifiedModel: ASTRA }).success, false);
  assert.equal(
    savedGrantSchema.safeParse({ ...grant, pendingIdentity: { token: '', received: 0 } }).success,
    false,
  );
  assert.equal(
    savedGrantSchema.safeParse({ ...grant, pendingIdentity: { token: 'fixture', received: -1 } }).success,
    false,
  );
  for (const access of ['?abc', 'abc?', ''])
    assert.equal(savedGrantSchema.safeParse({ ...grant, access }).success, false);
  assert.equal(savedGrantSchema.safeParse({ ...grant, binding: { ...binding, nonce: '' } }).success, false);
});
Then(
  'the account boundary refuses {string} before reading or sending a credential',
  async function (kind: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'account-lock-')));
    const lock = join(dir, 'rotation.lock');
    const spies: { mock: { restore(): void } }[] = [];
    const controller = new AbortController();
    const sentinel = Error('fixture I/O');
    let opens = 0,
      reads = 0,
      application = 0;
    const reg = {
      issuer: 'https://auth.openai.com' as const,
      client_id: 'oaiapp_fixture',
      accountHash: sha('fixture'),
    };
    const bareHost = { hostId: 'fixture', previous: reg, registered: () => assert.fail() };
    const account = storedAccount(
      bareHost,
      SOL,
      dir,
      () => {
        opens++;
        return {
          getPassword: () => {
            reads++;
            return JSON.stringify({
              binding: { id: reg.client_id, subject: reg.accountHash, nonce: 'fixture-nonce', iat: 1 },
              access: 'fixture',
              refresh: 'fixture-refresh',
              idToken: 'fixture-id',
              expires: Date.now() + 60000,
              scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
              verifiedModel: SOL,
            });
          },
          setPassword: () => assert.fail(),
          deletePassword: () => assert.fail(),
        };
      },
      async () => {
        application++;
        throw sentinel;
      },
    );
    try {
      if (kind === 'installation without consent handler') {
        await assert.rejects(account.signIn(controller.signal), { message: 'OPENAI_SIGN_IN_REQUIRED' });
        assert.equal(opens, 1);
        assert.equal(reads, 1);
      } else if (kind === 'cancelled installation') {
        const session = hostAccountSession({ ...bareHost, consentPage: () => assert.fail() }, SOL);
        const server = mock.method(http, 'createServer');
        spies.push(server);
        syncBuiltinESMExports();
        try {
          await assert.rejects(session.signIn(AbortSignal.abort()), { name: 'AbortError' });
          assert.equal(server.mock.callCount(), 0);
        } finally {
          session.close();
        }
      } else {
        if (kind === 'lock creation failure')
          spies.push(
            mock.method(fs, 'openSync', () => {
              throw sentinel;
            }),
          );
        if (kind === 'multiply linked lock') {
          writeFileSync(lock, '', { mode: 0o600 });
          linkSync(lock, join(dir, 'alias'));
        }
        if (kind === 'exposed lock') {
          writeFileSync(lock, '', { mode: 0o600 });
          chmodSync(lock, 0o640);
        }
        if (kind === 'lock of another uid')
          spies.push(mock.method(process as NodeJS.Process & { getuid(): number }, 'getuid', () => -1));
        if (kind === 'non-file lock') {
          writeFileSync(lock, '', { mode: 0o600 });
          const stat = statSync(lock);
          spies.push(mock.method(fs, 'lstatSync', () => Object.assign(stat, { isFile: () => false })));
        }
        if (kind === 'database IO failure')
          spies.push(
            mock.method(DatabaseSync.prototype, 'exec', () => {
              throw sentinel;
            }),
          );
        if (kind === 'already cancelled') controller.abort();
        if (kind === 'blocked lock cancellation') {
          spies.push(
            mock.method(DatabaseSync.prototype, 'exec', () => {
              throw Object.assign(Error(), { errcode: 5 });
            }),
          );
          spies.push(
            mock.method(
              timers,
              'setTimeout',
              async (ms: number, _value: unknown, opts: { signal: AbortSignal }) => {
                assert.equal(ms, 100);
                controller.abort();
                assert.ok(opts.signal.aborted);
                opts.signal.throwIfAborted();
              },
            ),
          );
        }
        syncBuiltinESMExports();
        const run = account.access(controller.signal);
        if (['database IO failure', 'lock creation failure'].includes(kind))
          await assert.rejects(run, (e) => e === sentinel);
        else if (['already cancelled', 'blocked lock cancellation'].includes(kind))
          await assert.rejects(run, { name: 'AbortError' });
        else await assert.rejects(run, { message: 'OPENAI_ACCOUNT_LOCK' });
        assert.equal(opens, 0);
        assert.equal(reads, 0);
      }
      assert.equal(application, 0);
    } finally {
      account.close();
      for (const s of spies) s.mock.restore();
      syncBuiltinESMExports();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then('account installation handles {string} and releases the host session', async function (kind: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'account-install-')));
  mkdirSync(join(root, 'state'), { mode: 0o700 });
  let closes = 0,
    signIns = 0;
  const logs: string[] = [],
    outputs: string[] = [];
  const model = SOL;
  const args =
    kind === 'missing model'
      ? []
      : kind === 'extra argument'
        ? [model, 'extra']
        : [kind === 'another model' ? 'invalid' : model];
  try {
    const proc = {
      argv: ['node', 'openai-sign-in.ts', ...args],
      env: { ARCHITECT_OS_RUNTIME_ROOT: root },
      stdout: { write: (s: string) => outputs.push(s) },
      stderr: { write: (s: string) => logs.push(s) },
    } as unknown as NodeJS.Process;
    const run = signInCommand(proc, (host, chosen, dir) => {
      assert.equal(chosen, model);
      assert.equal(dir, join(root, 'state/openai'));
      return {
        access: () => assert.fail(),
        close: () => {
          closes++;
        },
        signIn: async (signal) => {
          assert.ok(signal instanceof AbortSignal && !signal.aborted);
          signIns++;
          host.consentPage!('http://127.0.0.1:12345/');
          if (kind === 'refused consent') throw Error('fixture refusal');
        },
      };
    });
    assert.equal(await run, kind === 'initial setup' ? 0 : 1);
    const called = kind === 'initial setup' || kind === 'refused consent';
    assert.equal(signIns, Number(called));
    assert.equal(closes, Number(called));
    assert.deepEqual(logs, [
      ...(called ? ['Continue with ChatGPT: http://127.0.0.1:12345/\n'] : []),
      ...(kind === 'initial setup' ? [] : ['OpenAI sign-in failed.\n']),
    ]);
    assert.deepEqual(outputs, kind === 'initial setup' ? ['OpenAI account ready.\n'] : []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

Then(
  'a fresh host consumer verifies the {string} replacement before accessing the catalogue',
  async function (identity: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'key-verification-')));
    const client = 'oaiapp_fixture',
      model = ASTRA,
      issuer = 'https://auth.openai.com';
    const initial = {
      binding: { id: client, subject: sha('person'), nonce: 'original-nonce', iat: 1 },
      access: 'old',
      refresh: 'old-refresh',
      idToken: 'old-id',
      expires: 1,
      scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
      verifiedModel: model,
    };
    let saved = JSON.stringify(initial),
      exchanges = 0,
      verifiers = 0,
      catalogues = 0;
    const now = Math.floor(Date.now() / 1000);
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = await new SignJWT({ nonce: initial.binding.nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
      .setIssuer(issuer)
      .setAudience(client)
      .setSubject(identity === 'same account' ? 'person' : 'another')
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(privateKey);
    const host = {
      hostId: 'fixture',
      previous: { issuer: 'https://auth.openai.com' as const, client_id: client, accountHash: sha('person') },
      registered: () => assert.fail(),
    };
    const store = () => ({
      getPassword: () => saved,
      setPassword: (s: string) => {
        saved = s;
      },
      deletePassword: () => assert.fail(),
    });
    const transport: typeof fetch = async (url, options) => {
      if (url === issuer + '/api/accounts/oauth/token') {
        assert.equal(++exchanges, 1);
        assert.equal((options!.body as URLSearchParams).get('refresh_token'), 'old-refresh');
        return Response.json({
          token_type: 'bearer',
          access_token: 'new',
          refresh_token: 'new-refresh',
          expires_in: 3600,
          id_token: jwt,
        });
      }
      if (String(url) === issuer + '/.well-known/jwks.json') {
        verifiers++;
        const item = JSON.parse(saved);
        assert.equal(item.refresh, 'new-refresh');
        assert.equal(item.idToken, 'old-id');
        assert.equal(item.pendingIdentity.token, jwt);
        assert.ok(Number.isSafeInteger(item.pendingIdentity.received));
        assert.equal(item.verifiedModel, undefined);
        if (verifiers === 1) return new Response(null, { status: 503 });
        return Response.json({
          keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256' }],
        });
      }
      assert.equal(url, 'https://api.openai.com/v1/models');
      assert.equal(options!.headers && new Headers(options!.headers).get('authorization'), 'Bearer new');
      catalogues++;
      return Response.json({ models: [{ slug: model, visibility: 'list' }] });
    };
    const consume = async () => {
      const session = storedAccount(host, model, dir, store, transport);
      try {
        return await session.access(new AbortController().signal);
      } finally {
        session.close();
      }
    };
    try {
      await assert.rejects(consume(), { message: 'OPENAI_ACCOUNT_UNAVAILABLE' });
      assert.equal(catalogues, 0);
      if (identity === 'same account') {
        assert.equal(await consume(), 'new');
        const item = JSON.parse(saved);
        assert.equal(item.binding.iat, now);
        assert.equal(item.pendingIdentity, undefined);
        assert.equal(item.verifiedModel, model);
        assert.equal(item.idToken, jwt);
        assert.equal(await consume(), 'new');
        assert.equal(catalogues, 1);
      } else {
        await assert.rejects(consume(), { message: 'OPENAI_ACCOUNT_IDENTITY' });
        assert.equal(catalogues, 0);
      }
      assert.equal(exchanges, 1);
      assert.equal(verifiers, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
