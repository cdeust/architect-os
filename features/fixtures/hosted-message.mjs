// Only external services are simulated: the forge, the API behind the proxy, and in place of srt a session that posts
// one request. Run the job, the host, the journal, the session tool and its auth proxy together.
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { mock } from 'node:test';
import { canonicalIntent, parseIntent } from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';

const [, , fault, sha] = process.argv;
const attempt = process.env.GITHUB_RUN_ATTEMPT ?? '1';
const source =
  '# Intent: Extend clsx\nAuthor: Team\nStatus: ready\n\n## Problem\nSets are ignored.\n\n## Proposed outcome\nSupport Sets.\n\n## Affected users and systems\nDevelopers.\n\n## Constraints\nPreserve size.\n';
const form = loadIntentForm();
const grounding = {
  commit: sha,
  tree: 'c'.repeat(40),
  producer: { version: '0.15.0', binary_sha256: hash('sha256', 'fixture') },
  graph_stats: { nodes: 1, edges: 0, communities: 0, processes: 0 },
  matched_symbols: [],
};
const digest = hash('sha256', JSON.stringify(grounding));
const secret = 'fixture-private-response';
const subscription = 'fixture-private-subscription';
const model = 'claude-fable-5-2';
Object.assign(process.env, {
  GITHUB_TOKEN: 'fixture-only',
  GITHUB_REPOSITORY: 'o/r',
  GITHUB_RUN_ID: '900',
  GITHUB_RUN_ATTEMPT: attempt,
  STAGE_ATTEMPT: '1',
  STAGE: 'spec',
  STEP: 'demo',
  EXECUTION_SHA: sha,
  DEFINE_GROUNDING: Buffer.from(JSON.stringify(grounding)).toString('base64'),
  DEFINE_GROUNDING_SHA256: digest,
  INTENT_SOURCE_SHA256: hash('sha256', source),
  INTENT_FEATURE_SHA256: hash('sha256', canonicalIntent(form, parseIntent(form, source)).trim()),
  CLAUDE_CODE_OAUTH_TOKEN: subscription,
});

const repo = 'https://api.github.com/repos/cdeust/architect-os/git/';
const size = Buffer.byteLength(source);
const blob = hash('sha1', 'blob ' + size + '\0' + source);
const network = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url.startsWith('http://127.0.0.1:')) return network(url, init);
  if (url === repo + 'ref/heads/spec/demo/' + sha) {
    console.log('proposal');
    return new Response(null, { status: 404 });
  }
  if (url === 'https://api.github.com/repos/o/r/actions/runs/900/jobs?filter=all&per_page=100&page=1') {
    console.log('jobs of the run');
    const steps = [{ name: 'Generate the reviewed package from the accepted merge', conclusion: 'failure' }];
    return Response.json({
      jobs: [{ name: 'loop / generate and review spec', run_attempt: 1, completed_at: null, steps }],
    });
  }
  if (url === repo + 'trees/' + sha + '?recursive=1') {
    console.log('tree');
    return Response.json({
      truncated: false,
      tree: [{ type: 'blob', mode: '100644', path: 'steps/_review/demo/intent.md', sha: blob, size }],
    });
  }
  if (url === repo + 'blobs/' + blob) {
    console.log('intent');
    return Response.json({
      sha: blob,
      size,
      encoding: 'base64',
      content: Buffer.from(source).toString('base64'),
    });
  }
  throw Error('unexpected request');
};

// The worktree of the sessions is another scenario's: here only the one command is seen.
const fingerprint = '../../packages/sandbox/dist/src/tree-fingerprint.js';
const worktree = join(process.cwd(), '.claude/worktrees', 'define-' + sha);
mock.module(fingerprint, {
  exports: {
    ...(await import(fingerprint)),
    hostGit: (_name, cwd, args, env) => {
      console.log('worktree');
      assert.equal(cwd, process.cwd());
      assert.deepEqual(args, ['worktree', 'add', '-q', '--detach', worktree, 'HEAD']);
      assert.ok(!Object.values(env).includes(subscription));
      return Buffer.alloc(0);
    },
  },
});

/** What the API answers to the one request of the session, by fault; a session that ends well is refused no answer. */
const refused = {
  'rate limit': [429, 'rate_limit_error'],
  account: [400, 'invalid_request_error'],
  'expired subscription': [401, 'authentication_error'],
  overload: [529, 'overloaded_error'],
}[fault];
const upstream = createServer((request, response) => {
  console.log('messages');
  assert.equal(request.headers.authorization, 'Bearer ' + subscription);
  assert.equal(request.headers['x-api-key'], undefined);
  request.resume();
  const [status, type] = refused;
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ type: 'error', error: { type, message: secret }, request_id: secret }));
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
upstream.unref();

// The usage journal of the proxy stays out of the one of the workstation.
const runtimeRoot = join(process.env.RUNNER_TEMP, 'session-runtime');
mkdirSync(join(runtimeRoot, 'state'), { recursive: true, mode: 0o700 });

/** The stream of a session that answered. */
const answered = () => {
  const usage = {
    input_tokens: 1,
    output_tokens: 1,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
  const ended = { subtype: 'success', is_error: false, num_turns: 1, duration_ms: 1, total_cost_usd: 0 };
  return [
    { type: 'assistant', message: { id: 'answer', model } },
    { type: 'result', ...ended, result: secret, permission_denials: [], usage, modelUsage: {} },
  ]
    .map((event) => JSON.stringify({ ...event, session_id: 'session' }) + '\n')
    .join('');
};
/** What the client of the lockfile writes when no model read the request, recorded on 23 December 2026 (journal 426). */
const unread = readFileSync('tools/define/features/fixtures/account-limit.jsonl', 'utf8');

/** The stream of a session served by `served`, or of one that ends before its result. */
const stream = (served) =>
  [
    { type: 'assistant', session_id: 'session', message: { model: served, content: [] } },
    ...(fault === 'cut session'
      ? []
      : [{ type: 'result', subtype: 'success', session_id: 'session', result: secret }]),
  ]
    .map((event) => JSON.stringify(event) + '\n')
    .join('');

const stepTool = '@architect-os/sandbox/step-tool';
const real = await import(stepTool);
const { startAuthProxy } = await import('../../packages/sandbox/dist/src/auth-proxy.js');
mock.module(stepTool, {
  exports: {
    ...real,
    codeToolSession: (dependencies) =>
      real.codeToolSession((tool) => {
        assert.equal(tool, 'spec.json');
        const given = dependencies(tool);
        assert.equal(given.cwd, worktree);
        assert.match(readFileSync(given.systemPrompt(), 'utf8'), /character allowance/);
        return {
          ...given,
          runtimeRoot,
          startProxy: (options) =>
            startAuthProxy({ ...options, upstream: 'http://127.0.0.1:' + upstream.address().port }),
          runner: ({ authProxyPort, sessionToken }) => ({
            start: async ({ command, profile }) => {
              assert.equal(profile, 'reviewer');
              assert.equal(command[command.indexOf('--model') + 1], model);
              // The request is all the session reads: no native tool, no MCP server, and no later flag gives one back.
              assert.deepEqual(
                command.filter((word) => /^--(tools|allowed|mcp|strict-mcp|plugin|add-dir)/i.test(word)),
                ['--strict-mcp-config', '--tools='],
              );
              const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
              const session = async () => {
                assert.equal(await text(stdin), 'fixture-draft-prompt');
                if (refused) {
                  const answer = await fetch('http://127.0.0.1:' + authProxyPort + '/v1/messages', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', 'x-api-key': sessionToken },
                    body: JSON.stringify({ model, max_tokens: 4, messages: [] }),
                  });
                  assert.equal(answer.status, refused[0]);
                  await answer.text();
                  const error = {
                    'rate limit': 'rate_limit',
                    overload: 'overloaded',
                    'expired subscription': 'authentication_failed',
                  }[fault];
                  if (error) stdout.write(unread.replace('"error":"rate_limit"', `"error":"${error}"`));
                } else if (fault === 'answered') {
                  console.log('answered');
                  stdout.write(answered());
                } else stdout.write(stream(fault === 'another model' ? 'claude-other' : model));
                stdout.end();
                stderr.end(secret);
                return { code: refused ? 1 : 0, signal: null };
              };
              const exited = session();
              return { stdin, stdout, stderr, exited, stop: () => exited };
            },
          }),
        };
      }),
  },
});

mock.module('../../tools/define/dist/src/infrastructure/prd-gen.js', {
  exports: {
    async withPlanningSpec(_node, _root, _home, _temp, config, use) {
      const run_id = 'run_fixture_native';
      const model_route = config.drafter.route;
      const invocation = {
        invocation_id: 'section_generate_requirements',
        subagent_type: 'architect',
        description: 'Draft',
        prompt: 'fixture-draft-prompt',
        model_route,
        model: model_route.model,
        isolation: 'none',
      };
      let action = {
        kind: 'spawn_subagents',
        purpose: 'draft',
        batch_id: 'section_generate_requirements',
        invocations: [invocation],
      };
      return use(
        async (tool, args) => {
          if (tool === 'start_pipeline') {
            assert.deepEqual(args.define_grounding_v1, grounding);
            assert.equal(args.request_size, undefined);
            assert.equal(config.reviewer.route.model, 'claude-opus-5-5');
            return JSON.stringify({
              run_id,
              state_summary: {
                define_grounding_sha256: digest,
                planning_stage: 'define',
                accepted_intent_v1: args.accepted_intent_v1,
              },
            });
          }
          if (tool === 'submit_action_result') {
            const invocation_id = 'section_generate_requirements';
            const model_receipt = { provider: 'anthropic', model, session_id: 'session' };
            assert.deepEqual(args.result.responses, [
              fault === 'answered'
                ? { invocation_id, raw_text: secret, model_receipt }
                : { invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' },
            ]);
            action = { kind: 'failed', step: 'draft', reason: 'route_refused (reply_error): fixture-detail' };
            return JSON.stringify({ run_id });
          }
          assert.equal(tool, 'get_pipeline_state');
          return JSON.stringify({
            run_id,
            action,
            __page: { offset: 0, count: 1, total: 1, next_offset: null },
          });
        },
        async () => {},
      );
    },
  },
});

await import('../../scripts/hosted-spec.mjs');
