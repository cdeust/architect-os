import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { planningProof, type SpecPlanningConfig, type SpecRoute } from '@architect-os/contracts';
import { wholeReply, type Piece } from '../application/whole-reply.js';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { DefineSource } from '../domain/source.js';

/**
 * The operator's pinned producer: the physical `mcp-server/index.js` of the plugin root, started only when its
 * SHA-256 equals the digest the operator gave. Every launch of the producer passes here, reads and planning alike.
 */
export function pinnedBundle(root: string, sha256: string): string {
  const bundle = join(realpathSync(root), 'mcp-server', 'index.js');
  if (
    realpathSync(bundle) !== bundle ||
    createHash('sha256').update(readFileSync(bundle)).digest('hex') !== sha256
  ) {
    throw Error('SPEC_BUNDLE_MISMATCH');
  }
  return bundle;
}

/** The text of an answer. A part that holds none reads `undefined`, which is no JSON: such an answer is no piece. */
const textOf = ({ content }: CallToolResult): string =>
  ''.concat(...content.map((part) => String((part as { text?: string }).text)));

/**
 * Only read projections from the local operator's pinned bundle. It is started directly, never through the plugin's
 * `bin/ensure-deps.mjs`, so a read installs nothing: the operator provisions the bundle's runtime dependencies first.
 */
export async function readProjection(
  node: string,
  root: string,
  sha256: string,
  args:
    | { run_id: string; format: 'define_handoff_v1' }
    | { run_id: string; format: 'verified_plan_v1'; plan_step: string },
) {
  const bundle = pinnedBundle(root, sha256);
  const transport = new StdioClientTransport({
    command: node,
    args: [bundle],
    env: { PRD_GEN_SKILL_CONFIG: join(realpathSync(root), 'packages', 'skill', 'skill-config.json') },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'architect-os-define', version: '0.1.0' });
  try {
    await client.connect(transport);
    const ask = (piece: Piece) =>
      client.request(
        { method: 'tools/call', params: { name: 'get_pipeline_state', arguments: { ...args, ...piece } } },
        CallToolResultSchema,
      );
    const first = await ask({});
    const text = await wholeReply(args.run_id, async (piece) =>
      textOf(piece.text_offset === undefined ? first : await ask(piece)),
    );
    // A reply that is no piece goes to its reader as it is: a refusal, or one of another form than one text.
    return text === textOf(first) ? first : { ...first, content: [{ type: 'text' as const, text }] };
  } finally {
    await transport.close();
  }
}

export function prdGenSource(node: string, root: string, sha256: string): DefineSource {
  return {
    getHandoff: (run_id) => readProjection(node, root, sha256, { run_id, format: 'define_handoff_v1' }),
  };
}

const routeEnv = ({ provider, model }: SpecRoute) => `${provider}/${model}`;

/** A separate MCP instance per host journal, using the installed distribution. */
export async function withPlanningSpec<T>(
  node: string,
  root: string,
  home: string,
  temporary: string,
  config: SpecPlanningConfig,
  use: (
    call: (tool: string, arguments_: Record<string, unknown>) => Promise<string>,
    checkStartup: () => Promise<void>,
  ) => Promise<T>,
  stage?: 'define' | 'plan',
): Promise<T> {
  let transport: StdioClientTransport | undefined;
  const client = new Client({ name: 'architect-os-planning', version: '0.1.0' });
  const connect = async () => {
    if (!transport) {
      const plugin = realpathSync(root);
      const bundle = pinnedBundle(plugin, config.bundle_sha256);
      transport = new StdioClientTransport({
        command: node,
        args: [bundle],
        cwd: home,
        env: {
          HOME: home,
          USERPROFILE: home,
          TMPDIR: temporary,
          TMP: temporary,
          TEMP: temporary,
          PRD_GEN_SKILL_CONFIG: join(plugin, 'packages', 'skill', 'skill-config.json'),
          PRD_GEN_PLAN_DRAFTER: routeEnv(config.drafter.route),
          PRD_GEN_PLAN_REVIEWER: routeEnv(config.reviewer.route),
          ...(config.verdict_cap === undefined
            ? {}
            : { PRD_GEN_PLAN_VERDICT_CAP: String(config.verdict_cap) }),
          ...(config.panel_reviewer
            ? { PRD_GEN_PLAN_PANEL_REVIEWER: routeEnv(config.panel_reviewer.route) }
            : {}),
        },
        stderr: 'ignore',
      });
      await client.connect(transport);
    }
  };
  const negotiateStartup = async () => {
    await connect();
    const { tools } = await client.listTools();
    const projection = tools.find((tool) => tool.name === 'get_pipeline_state');
    // SDK 1.32.2 ToolSchema validates each inputSchema.properties value as an object.
    const format = projection?.inputSchema.properties?.['format'] as Record<string, unknown> | undefined;
    const formats = format?.['enum'];
    if (
      !Array.isArray(formats) ||
      !formats.includes('define_handoff_v1') ||
      !formats.includes(stage === 'define' ? 'define_review_v1' : 'reviewed_plan_v1')
    )
      throw Error('SPEC_REVIEWED_PROJECTION_UNAVAILABLE');
    const start = tools.find((tool) => tool.name === 'start_pipeline');
    const planning = start?.inputSchema.properties?.['planning_stage'] as Record<string, unknown> | undefined;
    if (stage === 'define' && planning?.['const'] !== 'define') throw Error('SPEC_DEFINE_STAGE_UNAVAILABLE');
    const source = start?.inputSchema.properties?.['reviewed_define_v1'] as
      Record<string, unknown> | undefined;
    if (stage === 'plan' && source?.['type'] !== 'object') throw Error('SPEC_PLAN_STAGE_UNAVAILABLE');
    const cortex = start?.inputSchema.properties?.['cortex_enabled'] as Record<string, unknown> | undefined;
    if (cortex?.['type'] !== 'boolean') throw Error('SPEC_OPTIONAL_CORTEX_UNAVAILABLE');
    const intent = start?.inputSchema.properties?.['accepted_intent_v1'] as
      Record<string, unknown> | undefined;
    if (config.intent_source && intent?.['type'] !== 'object')
      throw Error('SPEC_ACCEPTED_INTENT_UNAVAILABLE');
    const policy = start?.inputSchema.properties?.['policy_skills'] as Record<string, unknown> | undefined;
    if (planningProof(config) && policy?.['type'] !== 'object') throw Error('SPEC_POLICY_UNAVAILABLE');
  };
  let negotiation: Promise<void> | undefined;
  // Reuse the checked connection after driveSpec durably records the start intent.
  const checkStartup = () => (negotiation ??= negotiateStartup());
  try {
    return await use(async (name, args) => {
      if (name === 'start_pipeline') await checkStartup();
      else await connect();
      const response = await client.request(
        {
          method: 'tools/call',
          params: { name, arguments: args },
        },
        CallToolResultSchema,
      );
      const part = response.content[0]!;
      if (response.content.length !== 1 || part.type !== 'text') throw Error(`SPEC_TOOL_REFUSED: ${name}`);
      if (response.isError) throw Error(`SPEC_TOOL_REFUSED: ${name}`);
      return part.text;
    }, checkStartup);
  } finally {
    await transport?.close();
  }
}
