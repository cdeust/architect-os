// Only external services are simulated. Run the job, host, journal, federation and Messages proxy together.
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mock } from 'node:test';
import { canonicalIntent, parseIntent } from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';

const sha = process.argv[3];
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
const issuer = 'https://fixture.actions.githubusercontent.com/oidc';
const secret = 'fixture-private-response';
Object.assign(process.env, {
  GITHUB_TOKEN: 'fixture-only',
  GITHUB_RUN_ATTEMPT: '1',
  STAGE_ATTEMPT: '1',
  STAGE: 'spec',
  STEP: 'demo',
  EXECUTION_SHA: sha,
  DEFINE_GROUNDING: Buffer.from(JSON.stringify(grounding)).toString('base64'),
  DEFINE_GROUNDING_SHA256: digest,
  INTENT_SOURCE_SHA256: hash('sha256', source),
  INTENT_FEATURE_SHA256: hash('sha256', canonicalIntent(form, parseIntent(form, source)).trim()),
  ACTIONS_ID_TOKEN_REQUEST_URL: issuer,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-private-request',
  RULE: 'fixture-rule',
  ORGANIZATION: 'fixture-organization',
  ACCOUNT: 'fixture-account',
  WORKSPACE: 'fixture-workspace',
});

const repo = 'https://api.github.com/repos/cdeust/architect-os/git/';
const size = Buffer.byteLength(source);
const blob = hash('sha1', 'blob ' + size + '\0' + source);
globalThis.fetch = async (url, init) => {
  if (url === repo + 'ref/heads/spec/demo/' + sha) {
    console.log('proposal');
    return new Response(null, { status: 404 });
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
  if (url === issuer + '?audience=https%3A%2F%2Fapi.anthropic.com') {
    console.log('identity');
    assert.equal(init.headers.authorization, 'Bearer fixture-private-request');
    return Response.json({ value: 'fixture-private-assertion' });
  }
  if (url === 'https://api.anthropic.com/v1/oauth/token') {
    console.log('exchange');
    assert.equal(JSON.parse(init.body).assertion, 'fixture-private-assertion');
    return Response.json({ access_token: 'fixture-private-access', expires_in: 3600 });
  }
  if (url === 'https://api.anthropic.com/v1/models/claude-fable-5-2') {
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.authorization, 'Bearer fixture-private-access');
    console.log('capacity');
    return Response.json({ type: 'model', id: 'claude-fable-5-2', max_tokens: 128000 });
  }
  if (url === 'https://api.anthropic.com/v1/messages') {
    const sent = JSON.parse(init.body);
    assert.equal(sent.model, 'claude-fable-5-2');
    assert.equal(sent.max_tokens, 128000);
    assert.equal(sent.stream, true);
    assert.match(sent.system, /character allowance/);
    assert.doesNotMatch(sent.system, /output tokens/);
    assert.equal(sent.messages[0].content, 'fixture-draft-prompt');
    console.log('messages');
    assert.equal(init.headers.authorization, 'Bearer fixture-private-access');
    if (process.argv[2] === 'rate limit') return new Response(secret, { status: 429 });
    if (['account', 'long prompt'].includes(process.argv[2])) {
      const prefix =
        process.argv[2] === 'account'
          ? 'You have reached your specified workspace API usage limits.'
          : 'prompt is too long: ';
      return Response.json(
        {
          type: 'error',
          error: { type: 'invalid_request_error', message: prefix + secret },
          request_id: secret,
        },
        { status: 400 },
      );
    }
    const events = [
      {
        type: 'message_start',
        message: { type: 'message', role: 'assistant', id: 'msg_fixture', model: sent.model, content: [] },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: secret } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        usage: { output_tokens: sent.max_tokens },
        delta: { stop_reason: process.argv[2] === 'truncation' ? 'max_tokens' : secret },
      },
      { type: 'message_stop' },
    ];
    return new Response(
      events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }
  throw Error('unexpected request');
};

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
            assert.deepEqual(args.result.responses, [
              { invocation_id: 'section_generate_requirements', error: 'SPEC_NATIVE_RECEIPT_REFUSED' },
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
