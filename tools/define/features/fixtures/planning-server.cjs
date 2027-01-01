const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { createInterface } = require('node:readline');

function capabilitiesForTest() {
  return ['define_handoff_v1', 'reviewed_plan_v1', 'define_review_v1'];
}

function schemaForTest() {
  return {
    projection: { type: 'object', properties: { format: { type: 'string', enum: capabilitiesForTest() } } },
    start: {
      type: 'object',
      properties: {
        cortex_enabled: { type: 'boolean' },
        accepted_intent_v1: { type: 'object' },
        define_grounding_v1: { type: 'object' },
        reviewed_define_v1: { type: 'object' },
        planning_stage: { type: 'string', const: 'define' },
      },
    },
  };
}

async function serve() {
  const replay = existsSync(__dirname + '/projection.json') && require('./projection.json');
  // Reopening a completed Define reads its projection without starting the producer again.
  let localDefine =
    replay?.review &&
    existsSync('spec-started') &&
    JSON.parse(readFileSync('spec-started', 'utf8')).planning_stage === 'define';
  let client;
  let submission;
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result;
    if (method === 'initialize') {
      client = params.clientInfo;
      result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      };
    } else if (method === 'tools/list') {
      appendFileSync('tools-listed', 'listed\n');
      const schemas = schemaForTest();
      result = {
        tools: [
          {
            name: 'start_pipeline',
            inputSchema: schemas.start,
          },
          {
            name: 'get_pipeline_state',
            inputSchema: schemas.projection,
          },
        ],
      };
    } else {
      const { name, arguments: args } = params;
      if (name === 'start_pipeline') localDefine = replay.review && args.planning_stage === 'define';
      const run_id = localDefine ? replay.define.handoff.run_id : 'run_fixture_native';
      let body;
      switch (name) {
        case 'start_pipeline':
          appendFileSync('spec-started', JSON.stringify(args) + '\n');
          body = { run_id };
          if (args.accepted_intent_v1) {
            body.state_summary = {
              accepted_intent_v1: args.accepted_intent_v1,
              define_grounding_sha256:
                args.define_grounding_v1 &&
                createHash('sha256').update(JSON.stringify(args.define_grounding_v1)).digest('hex'),
              planning_stage: args.reviewed_define_v1 ? 'plan' : args.planning_stage,
            };
            appendFileSync('intent-accepted', 'yes');
          }
          break;
        case 'get_pipeline_state': {
          if (replay) {
            if (args.format === 'action') {
              const turns = existsSync('submitted.ndjson')
                ? readFileSync('submitted.ndjson', 'utf8').trim().split('\n').length
                : 0;
              const action = (localDefine ? replay.defineActions : replay.actions)[turns] ?? replay.done;
              const count = action.invocations?.length ?? 0;
              body = { run_id, action, __page: { offset: 0, count, total: count, next_offset: null } };
            } else if (args.format === 'define_handoff_v1') body = replay.define;
            else if (args.format === 'define_review_v1') body = replay.review;
            else if (args.format === 'reviewed_plan_v1') {
              if (!replay.review && !existsSync('projection-lost')) {
                appendFileSync('projection-lost', 'lost');
                process.exit(0);
              }
              body = replay.projection;
            }
            break;
          }
          const invocation = {
            invocation_id: 'first',
            subagent_type: 'author',
            description: 'draft',
            prompt: 'Write a proposal',
            model: 'fixture-author',
            model_route: { provider: 'openai', model: 'fixture-author' },
            isolation: 'none',
          };
          const action =
            submission || require('node:fs').existsSync('intent-accepted')
              ? {
                  kind: 'done',
                  summary: '',
                  outcome: { status: 'needs_attention', reasons: ['fixture complete'] },
                }
              : { kind: 'spawn_subagents', purpose: 'draft', batch_id: 'batch', invocations: [invocation] };
          body = { run_id, action, __page: { offset: 0, count: 1, total: 1, next_offset: null } };
          break;
        }
        case 'submit_action_result':
          submission = args.result;
          appendFileSync('submitted.ndjson', JSON.stringify(submission) + '\n');
          body = { run_id };
          break;
        default:
          body = {
            client,
            method,
            name,
            args,
            cwd: process.cwd(),
            home: process.env.HOME,
            profile: process.env.USERPROFILE,
            tmp: [process.env.TMPDIR, process.env.TMP, process.env.TEMP],
            skill: process.env.PRD_GEN_SKILL_CONFIG,
            drafter: process.env.PRD_GEN_PLAN_DRAFTER,
            reviewer: process.env.PRD_GEN_PLAN_REVIEWER,
            panel: process.env.PRD_GEN_PLAN_PANEL_REVIEWER,
            verdict_cap: process.env.PRD_GEN_PLAN_VERDICT_CAP,
          };
      }
      const text = { type: 'text', text: JSON.stringify(body) };
      result = { content: [text] };
      if (name === 'error') result.isError = true;
      if (name === 'multiple') result.content.push(text);
      if (name === 'empty') result.content = [];
      if (name === 'image') result.content = [{ type: 'image', data: 'YQ==', mimeType: 'image/png' }];
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  }
  appendFileSync('transport-closed', 'closed\n');
}

serve().catch(() => {
  process.exitCode = 1;
});
