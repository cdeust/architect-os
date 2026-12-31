// Public, credential-free check of a session on the host of the OpenAI route. A Build and a Review of the historical
// inputs run their tools in the real sandbox; the model is a script written here. No request leaves, and no approval,
// replay slot, Step or specimen evidence is issued.
import './require-sandbox-room.mjs';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { gitSpecimenWorkspace, specimenSources, specimensFileSchema } =
  await import('../packages/sandbox/dist/src/specimen-tool.js');
const { PKG } = await import('../packages/sandbox/dist/src/code-tool.js');
const { sessionPlace } = await import('../packages/sandbox/dist/src/responses-agent.js');
const { parseTool } = await import('../packages/sandbox/dist/src/tool.js');
const { verdictJsonSchema } = await import('../packages/sandbox/dist/src/review-verdict.js');
const { buildBrief, reviewBrief } = await import('../packages/sandbox/dist/src/step-tool.js');
const { loadHostedModelPreset } = await import('../tools/plan/dist/src/infrastructure/model-preset.js');
const { openaiAgent } = await import('./openai-agent.mjs');

const root = dirname(import.meta.dirname);
const source = specimenSources();
const { specimens } = specimensFileSchema().parse(JSON.parse(source.readSpecimens()));
const { execution, published } = loadHostedModelPreset('openai');
const receipt = { request: 1, terminal: 'completed', inputTokens: 1, outputTokens: 1 };
const verdict = { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] };
const says = (text) => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text }],
});

/** The port of the host, with one tool of `asked` in each answer, then `last`. `sent` keeps each request. */
function scriptedHost(asked, last) {
  const sent = [];
  return {
    sent,
    ready: async () => true,
    maxInputTokens: (model) => published[model].maxInputTokens,
    count: async (fields) => ({
      counted: 1,
      async send(record) {
        const next = asked[sent.push(fields) - 1];
        const used = { ...receipt, model: fields.model };
        record(used);
        const call = next && {
          type: 'function_call',
          call_id: 'call_' + sent.length,
          name: next[0],
          arguments: JSON.stringify(next[1]),
        };
        return { id: 'resp_' + sent.length, output: [call ?? says(last)], receipt: used };
      },
    }),
  };
}

for (const role of ['build', 'review']) {
  const item = specimens.find((s) => s.id === role + '-anchor');
  const tool = parseTool(JSON.parse(source.readLauncher(item.tool)));
  const brief = source.readInput(item.brief);
  const review = role === 'review';
  const [{ file: path, contains }] = review ? item.expected.defects : item.expected.files;
  const patch = item.patch && source.readInput(item.patch);
  const workspace = gitSpecimenWorkspace(root, process.env).open(item.id, item.base, patch);
  try {
    const request = {
      config: { ...execution[role], effort: item.effort, limitSeconds: item.limitSeconds },
      worktree: workspace.root,
      systemPrompt: source.readLauncher(tool.launcherPromptFile),
      maxBytes: tool.authProxy.policy.maxBodyBytes,
      brief: review ? reviewBrief(brief, item.acceptance, []) : buildBrief(brief, []),
      ...(review && { reviewSchema: verdictJsonSchema() }),
      onOutput: () => {},
    };
    const asked = [
      ...(review ? [] : [['write', { path, content: contains }]]),
      ['read', { path, offset: null }],
      ['bash', { command: 'git rev-parse HEAD', wait_seconds: null }],
    ];
    const host = scriptedHost(asked, review ? JSON.stringify(verdict) : 'Checked offline.');
    const outcome = await openaiAgent(host).play(request, sessionPlace(process, PKG));
    assert.deepEqual([outcome.exitCode, outcome.measure.completed], [0, true], item.id);
    assert.deepEqual(outcome.measure.structuredOutput, review ? verdict : undefined);
    const [first] = host.sent;
    assert.equal(first.model, request.config.model);
    const [rules, given] = first.input;
    assert.equal(rules.role, 'developer');
    assert.ok(rules.content[0].text.startsWith(request.systemPrompt));
    assert.equal(given.content[0].text, request.brief);
    const names = first.tools.map(({ name }) => name);
    assert.deepEqual(names, review ? ['bash', 'read'] : ['bash', 'read', 'edit', 'write']);
    // What the tools said comes back from the sandbox, on the historical tree.
    const said = host.sent
      .at(-1)
      .input.filter(({ type }) => type === 'function_call_output')
      .map(({ output }) => output);
    assert.equal(said.length, asked.length);
    assert.ok(said.at(-2).includes(review ? 'export' : contains), said.at(-2));
    assert.ok(said.at(-1).includes(workspace.commit), said.at(-1));
    assert.deepEqual(workspace.changes(), review ? [] : [path]);
    console.log(item.id + ' at ' + item.base + ' verified offline. No inference or evidence issued.');
  } finally {
    workspace.dispose();
  }
}
