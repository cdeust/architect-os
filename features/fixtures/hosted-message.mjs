// Only external services are simulated. Run the job, host, journal, federation and Messages proxy together.
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFileSync, writeSync } from 'node:fs';
import { mock } from 'node:test';
import { canonicalIntent, parseIntent, reviewFolder } from '@architect-os/contracts';
import { loadIntentForm, loadPlanForm } from '@architect-os/sandbox';
import { settingsForLauncher } from '../../scripts/planning-launcher.mjs';
import { packSpecStage } from '../../tools/plan/dist/src/application/spec-stage.js';

const [, , trial, sha] = process.argv;
const plan = trial === 'plan';
const step = plan ? 'clsx-set' : 'demo';
const stage = plan ? 'plan' : 'spec';
const retry = trial === 'revised draft' || trial === 'partial retry';
let requests = 0;
// The interruption deliberately bypasses Node's asynchronous stdout flush.
const trace = (name) => writeSync(1, name + '\n');
const source =
  '# Intent: Extend clsx\nAuthor: Team\nStatus: ready\n\n## Problem\nSets are ignored.\n\n## Proposed outcome\nSupport Sets.\n\n## Affected users and systems\nDevelopers.\n\n## Constraints\nPreserve size.\n';
const form = loadIntentForm();
const issuer = 'https://fixture.actions.githubusercontent.com/oidc';
const secret = 'fixture-private-response';
Object.assign(process.env, {
  GITHUB_TOKEN: 'fixture-only',
  GITHUB_REPOSITORY: 'cdeust/architect-os',
  GITHUB_RUN_ID: '307',
  GITHUB_RUN_ATTEMPT: '1',
  STAGE_ATTEMPT: '1',
  STAGE: stage,
  STEP: step,
  EXECUTION_SHA: sha,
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
// Repack the accepted Define with the actual launcher routes, as in the hosted Build fixture.
const example = (name) => readFileSync('tools/plan/features/fixtures/clsx-set/' + name, 'utf8');
const files = { [reviewFolder(step) + '/intent.md']: Buffer.from(source) };
let projection;
if (plan) {
  const { settings } = settingsForLauncher();
  const routes = { drafter: settings.drafter.route, reviewer: settings.reviewer.route };
  const accepted_intent_v1 = {
    source_sha256: process.env.INTENT_SOURCE_SHA256,
    feature_sha256: process.env.INTENT_FEATURE_SHA256,
  };
  projection = JSON.parse(example('reviewed-plan.json'));
  const { reviewed_plan, define_review } = projection;
  for (const review of [define_review, reviewed_plan]) Object.assign(review, routes);
  const { run_id } = reviewed_plan;
  const review = JSON.stringify({ step, run_id, accepted_intent_v1, define_review }) + '\n';
  Object.assign(
    files,
    packSpecStage(
      { step, accepted_intent_v1, ...routes },
      { status: 'define_reviewed', step, run_id, define: example('define.json'), review },
      loadPlanForm(),
    ),
  );
}
const tree = Object.entries(files).map(([path, bytes]) => ({
  type: 'blob',
  mode: '100644',
  path,
  size: bytes.length,
  sha: hash('sha1', Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])),
}));
globalThis.fetch = async (url, init) => {
  if (url === repo + 'ref/heads/' + stage + '/' + step + '/' + sha) {
    trace('proposal');
    return new Response(null, { status: 404 });
  }
  if (url === repo + 'trees/' + sha + '?recursive=1') {
    trace('tree');
    return Response.json({ truncated: false, tree });
  }
  const blob = tree.find((entry) => url === repo + 'blobs/' + entry.sha);
  if (blob) {
    trace(blob.path.endsWith('/intent.md') ? 'intent' : 'spec');
    return Response.json({
      sha: blob.sha,
      size: blob.size,
      encoding: 'base64',
      content: files[blob.path].toString('base64'),
    });
  }
  if (url === issuer + '?audience=https%3A%2F%2Fapi.anthropic.com') {
    trace('identity');
    assert.equal(init.headers.authorization, 'Bearer fixture-private-request');
    return Response.json({ value: 'fixture-private-assertion' });
  }
  if (url === 'https://api.anthropic.com/v1/oauth/token') {
    trace('exchange');
    assert.equal(JSON.parse(init.body).assertion, 'fixture-private-assertion');
    return Response.json({ access_token: 'fixture-private-access', expires_in: 3600 });
  }
  if (url === 'https://api.anthropic.com/v1/messages') {
    trace('messages');
    assert.equal(init.headers.authorization, 'Bearer fixture-private-access');
    requests++;
    const { model, messages } = JSON.parse(init.body);
    assert.deepEqual(messages, [
      {
        role: 'user',
        content:
          requests === 1 ? 'fixture-draft-prompt' : plan ? 'fixture-review-prompt' : 'fixture-revised-prompt',
      },
    ]);
    if (trial === 'interruption') process.exit(2);
    if (trial === 'rate limit') return new Response(secret, { status: 429 });
    if (trial === 'transport') throw Error(secret);
    const refused = trial === 'private stop';
    const usage = {
      input_tokens: 1000 * requests,
      output_tokens: 25 * requests,
      cache_creation_input_tokens: 100 * requests,
      cache_read_input_tokens: 10 * requests,
    };
    if (trial === 'partial retry' && requests === 2) delete usage.cache_read_input_tokens;
    return Response.json({
      type: 'message',
      role: 'assistant',
      id: 'msg_fixture_' + requests,
      model,
      content: [{ type: 'text', text: refused ? secret : 'fixture-model-answer' }],
      usage: { ...usage, private_field: secret },
      stop_reason: refused ? secret : 'end_turn',
    });
  }
  throw Error('unexpected request');
};

mock.module('../../tools/define/dist/src/infrastructure/prd-gen.js', {
  exports: {
    async withPlanningSpec(_node, _root, _home, _temp, config, use) {
      const run_id = 'run_fixture_native';
      function batch(purpose, model_route, prompt) {
        const batch_id = plan ? 'spec_plan_' + purpose + '_' + hash('sha256', purpose) : 'draft';
        const invocation = {
          invocation_id: batch_id,
          subagent_type: 'architect',
          description: purpose,
          prompt,
          model_route,
          model: model_route.model,
          isolation: 'none',
        };
        return { kind: 'spawn_subagents', purpose, batch_id, invocations: [invocation] };
      }
      let action = batch('draft', config.drafter.route, 'fixture-draft-prompt');
      return use(
        async (tool, args) => {
          if (tool === 'start_pipeline')
            return JSON.stringify({
              run_id,
              state_summary: {
                planning_stage: args.reviewed_define_v1 ? 'plan' : args.planning_stage,
                accepted_intent_v1: args.accepted_intent_v1,
              },
            });
          if (tool === 'submit_action_result') {
            const [{ invocation_id, model_route }] = action.invocations;
            const refused = ['rate limit', 'private stop', 'transport'].includes(trial);
            assert.deepEqual(args.result.responses, [
              refused
                ? { invocation_id, error: 'SPEC_NATIVE_RECEIPT_REFUSED' }
                : {
                    invocation_id,
                    raw_text: 'fixture-model-answer',
                    model_receipt: { ...model_route, session_id: 'msg_fixture_' + requests },
                  },
            ]);
            // Spec can correct a section using the same two IDs and a fresh prompt.
            if (plan) {
              action =
                requests === 1
                  ? batch('review', config.reviewer.route, 'fixture-review-prompt')
                  : { kind: 'done', summary: 'complete', outcome: { status: 'passed', reasons: [] } };
            } else if (retry && requests === 1) {
              action = batch('draft', config.drafter.route, 'fixture-revised-prompt');
            } else {
              action = {
                kind: 'failed',
                step: 'draft',
                reason: refused
                  ? 'route_refused (reply_error): fixture-detail'
                  : 'semantic_review: fixture-detail',
              };
            }
            return JSON.stringify({ run_id });
          }
          assert.equal(tool, 'get_pipeline_state');
          if (plan && args.format === 'define_handoff_v1') return example('define.json').trimEnd();
          if (plan && args.format === 'reviewed_plan_v1') return JSON.stringify(projection);
          const count = action.invocations?.length ?? 0;
          return JSON.stringify({
            run_id,
            action,
            __page: { offset: 0, count, total: count, next_offset: null },
          });
        },
        async () => {},
      );
    },
  },
});

await import('../../scripts/hosted-spec.mjs');
