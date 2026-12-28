// Public, credential-free compatibility check. Stop at the boundary before every model
// request. No approval, replay slot, Step, session, usage or specimen evidence is issued.
import './require-sandbox-room.mjs';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { gitSpecimenWorkspace, specimenSources, specimensFileSchema } =
  await import('../packages/sandbox/dist/src/specimen-tool.js');
const { parseTool } = await import('../packages/sandbox/dist/src/tool.js');
const { verdictJsonSchema } = await import('../packages/sandbox/dist/src/review-verdict.js');
const { buildBrief, reviewBrief } = await import('../packages/sandbox/dist/src/step-tool.js');
const { loadHostedModelPreset } = await import('../tools/plan/dist/src/infrastructure/model-preset.js');
const { specimenAgent } = await import('./openai-agent.mjs');

const root = dirname(import.meta.dirname);
const source = specimenSources();
const { specimens } = specimensFileSchema().parse(JSON.parse(source.readSpecimens()));
const { execution } = loadHostedModelPreset('openai');
for (const role of ['build', 'review']) {
  const item = specimens.find((s) => s.id === role + '-anchor');
  const tool = parseTool(JSON.parse(source.readLauncher(item.tool)));
  const brief = source.readInput(item.brief);
  const review = role === 'review';
  const expected = review ? item.expected.defects : item.expected.files;
  const files = [...new Set(expected.map(({ file }) => file))];
  const patch = item.patch && source.readInput(item.patch);
  const workspace = gitSpecimenWorkspace(root, process.env).open(item.id, item.base, patch);
  try {
    let packet;
    const agent = specimenAgent({
      execute(config, instructions, input) {
        packet = { config, instructions, input: JSON.parse(input) };
        throw Error('OFFLINE');
      },
    });
    const request = {
      config: { ...execution[role], effort: item.effort, limitSeconds: item.limitSeconds },
      worktree: workspace.root,
      systemPrompt: source.readLauncher(tool.launcherPromptFile),
      maxBytes: tool.authProxy.policy.maxBodyBytes,
      brief: review ? reviewBrief(brief, item.acceptance, []) : buildBrief(brief, []),
      ...(review && { reviewSchema: verdictJsonSchema() }),
      onOutput: assert.fail,
    };
    await assert.rejects(agent[role](request, { origin: workspace.commit, files }), {
      message: review ? 'BUILD_RESPONSES_REVIEW_REFUSED' : 'BUILD_RESPONSES_EDIT_REFUSED',
    });
    assert.ok(packet, 'did not reach the offline request boundary for ' + item.id);
    assert.deepEqual(packet.config, request.config);
    assert.ok(packet.instructions.includes(request.systemPrompt));
    assert.deepEqual(
      packet.input.files.map((file) => file.path),
      files,
    );
    assert.equal(packet.input.brief, request.brief);
    if (review) {
      assert.deepEqual(
        packet.input.changed,
        files.map((path) => ({ path, status: 'A' })),
      );
      assert.ok(packet.input.files.every(({ before, after }) => before === null && after.length > 0));
    } else {
      assert.ok(packet.input.files.every(({ before }) => before === null));
    }
    assert.deepEqual(workspace.changes(), []);
    console.log(item.id + ' at ' + item.base + ' verified offline. No inference or evidence issued.');
  } finally {
    workspace.dispose();
  }
}
