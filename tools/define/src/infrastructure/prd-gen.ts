import { constants } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import {
  UNTIL_ANSWERED,
  planningProof,
  specPolicyBudgetRefusal,
  type SpecPlanningConfig,
  type SpecRoute,
} from '@architect-os/contracts';
import { SpecPolicyBudgetRefusal } from '../application/drive-spec.js';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { DefineSource } from '../domain/source.js';

/**
 * The longest message read from the producer: the longest text JavaScript holds. The SDK closes the transport at 10 MiB
 * unless told (client/stdio.d.ts, `maxBufferSize`); past this one, it closes and the call that waits is refused.
 */
const maxBufferSize = constants.MAX_STRING_LENGTH;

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
    maxBufferSize,
  });
  const client = new Client({ name: 'architect-os-define', version: '0.1.0' });
  try {
    await client.connect(transport);
    return await client.request(
      {
        method: 'tools/call',
        params: { name: 'get_pipeline_state', arguments: args },
      },
      CallToolResultSchema,
      UNTIL_ANSWERED,
    );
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

function refusedPolicyBudget(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Opaque tool errors do not prove that the producer allocated no run.
  }
  return specPolicyBudgetRefusal.safeParse(body).success;
}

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
          // The pinned Spec refuses to plan without this number and stops a review of more claims: the largest one its
          // schema admits (`PlanningRequestSchema.verdict_cap`, a safe integer) lets it judge every claim.
          PRD_GEN_PLAN_VERDICT_CAP: String(Number.MAX_SAFE_INTEGER),
          ...(config.panel_reviewer
            ? { PRD_GEN_PLAN_PANEL_REVIEWER: routeEnv(config.panel_reviewer.route) }
            : {}),
        },
        stderr: 'ignore',
        maxBufferSize,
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
        UNTIL_ANSWERED,
      );
      const part = response.content[0]!;
      if (response.content.length !== 1 || part.type !== 'text') throw Error(`SPEC_TOOL_REFUSED: ${name}`);
      if (response.isError) {
        if (
          name === 'start_pipeline' &&
          planningProof(config) &&
          response.structuredContent === undefined &&
          refusedPolicyBudget(part.text)
        )
          throw new SpecPolicyBudgetRefusal();
        throw Error(`SPEC_TOOL_REFUSED: ${name}`);
      }
      return part.text;
    }, checkStartup);
  } finally {
    await transport?.close();
  }
}
