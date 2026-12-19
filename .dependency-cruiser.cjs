/**
 * Architecture guard (npm run arch). Rules mirror docs/architecture.md and CLAUDE.md.
 * Component = gateway | services/<name> | modules/<name> | data | tools/<name>. Layers live in <component>/src/{domain,application,infrastructure,presentation}.
 */
const COMPONENT = '^(gateway|services/[^/]+|modules/[^/]+|data|tools/[^/]+)/';
const CONTRACTS = '^packages/contracts/';
// The single place that launches processes (platform-v3-srt.md, §6): adapters reach it through its port.
const SANDBOX = '^packages/sandbox/';
const LOCAL_TYPES = ['local', 'aliased', 'aliased-tsconfig', 'aliased-subpath-import', 'aliased-workspace'];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'No import cycles anywhere.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'domain-imports-only-domain-and-contracts',
      comment: 'domain imports only domain and @architect-os/contracts (and Node built-ins).',
      severity: 'error',
      from: { path: `${COMPONENT}src/domain/` },
      to: { pathNot: [`^$1/src/domain/`, CONTRACTS], dependencyTypesNot: ['core'] },
    },
    {
      name: 'application-imports-only-domain',
      comment: 'application depends on domain (and contracts), never on adapters or presentation.',
      severity: 'error',
      from: { path: `${COMPONENT}src/application/` },
      to: { pathNot: [`^$1/src/(domain|application)/`, CONTRACTS], dependencyTypesNot: ['core'] },
    },
    {
      name: 'infrastructure-imports-domain-application',
      comment:
        'infrastructure adapters implement domain ports; they do not reach presentation or the composition root. ' +
        'They may reach packages/sandbox, the SandboxRunner port through which every process is launched.',
      severity: 'error',
      from: { path: `${COMPONENT}src/infrastructure/` },
      to: {
        pathNot: [`^$1/src/(domain|application|infrastructure)/`, CONTRACTS, SANDBOX],
        dependencyTypes: LOCAL_TYPES,
      },
    },
    {
      name: 'presentation-imports-application',
      comment: 'presentation calls application use cases only.',
      severity: 'error',
      from: { path: `${COMPONENT}src/presentation/` },
      to: { pathNot: [`^$1/src/(application|presentation)/`, CONTRACTS], dependencyTypes: LOCAL_TYPES },
    },
    {
      name: 'composition-root-is-not-imported-by-layers',
      comment: 'src/main.ts is the single composition root; no layer may import it.',
      severity: 'error',
      from: { path: `${COMPONENT}src/(domain|application|infrastructure|presentation)/` },
      to: { path: `${COMPONENT}src/main\\.ts$` },
    },
    {
      name: 'no-import-between-components',
      comment: 'Components talk over the network. The only shared code is packages/contracts.',
      severity: 'error',
      from: { path: COMPONENT },
      to: { path: COMPONENT, pathNot: ['^$1/'] },
    },
    {
      name: 'contracts-has-no-component-dependency',
      comment:
        'packages/contracts holds schemas, types and the shared rules of the text a person reads (text.ts, markdown.ts: journal §282, §287); it never imports a component.',
      severity: 'error',
      from: { path: CONTRACTS },
      to: { path: COMPONENT },
    },
    {
      name: 'pg-only-in-data-infrastructure',
      comment: 'Only data/src/infrastructure may import pg. No database access outside data.',
      severity: 'error',
      from: { pathNot: '^data/src/infrastructure/' },
      to: { path: '(^|/)node_modules/(@types/)?pg(/|$)' },
    },
    {
      name: 'agent-sdk-only-in-worker',
      comment: 'The Claude Agent SDK runs only inside a worker: services/<name>/worker.',
      severity: 'error',
      from: { pathNot: '^services/[^/]+/worker/' },
      to: { path: '(^|/)node_modules/@anthropic-ai/claude-agent-sdk(/|$)' },
    },
    {
      name: 'mcp-sdk-only-in-presentation-and-infrastructure',
      comment:
        'The MCP SDK is allowed in presentation/infrastructure of gateway, services, modules and data (and in their step ' +
        'definitions), and in the infrastructure of a worker: its channel to the gateway on its own stdio (brick 1b.5), and in the dedicated host-side Define reader adapter.',
      severity: 'error',
      from: {
        pathNot:
          '^((gateway|services/[^/]+|modules/[^/]+|data)/(src/(presentation|infrastructure)|features)|services/[^/]+/worker/infrastructure)/|^tools/define/src/infrastructure/prd-gen\\.ts$',
      },
      to: { path: '(^|/)node_modules/@modelcontextprotocol/sdk(/|$)' },
    },
    {
      name: 'child-process-only-in-sandbox',
      comment:
        'Process launching lives behind the SandboxRunner port (docs/design/platform-v3-srt.md, §6). Named exceptions: ' +
        'tools/test-gate/src/infrastructure/git.ts, the single file through which the CI gate runs git (§7); ' +
        'tools/test-gate/src/infrastructure/replay.ts, the single file through which it runs cucumber-js to replay ' +
        'the verdicts of the mutation tool (rule 7); tools/deliver/src/infrastructure/host-process.ts, the single ' +
        'file through which the delivery command starts git, the client of the forge and the gate, on the host, ' +
        'where they need the credentials and the network a sandbox withholds (orchestration-fable-5-2.md, §14). ' +
        'tools/test-gate/src/infrastructure/tree-lease.ts, the native lease of the checkout of the gate. The guard of ' +
        'the checkout that the gate and the delivery share is started by packages/sandbox/src/git-worktree.ts. ' +
        'plugins/architect-os/lib/deliver.mjs, the single plugin host entry point that delegates operator subcommands ' +
        'to the operator-selected trusted <launcher>/aos executable. ' +
        'The host-side Define adapter starts the operator-selected plugin only through the separately bounded MCP SDK exception.',
      severity: 'error',
      from: {
        pathNot: [
          SANDBOX,
          '^tools/test-gate/src/infrastructure/git\\.ts$',
          '^tools/test-gate/src/infrastructure/replay\\.ts$',
          '^tools/test-gate/src/infrastructure/tree-lease\\.ts$', // Fixed native worktree lease and recovery adapter.
          '^tools/deliver/src/infrastructure/host-process\\.ts$',
          '^plugins/architect-os/lib/deliver\\.mjs$',
        ],
      },
      to: { path: '^(node:)?child_process$', dependencyTypes: ['core'] },
    },
    {
      name: 'step-admission-issuer-only-from-the-issuing-host',
      comment:
        'The production issuer of the Step admission receipt stays distinct from its consumers ' +
        '(orchestration-fable-5-2.md, §15, decision 7): only the issuing adapter of Plan imports it, behind ' +
        '`npm run plan -- approve` (which records the approval typed at the terminal), `npm run plan -- materialize`, ' +
        '`npm run admit` and `npm run admit -- proof` (which read that approval); `npm run step`, the code tool, a ' +
        'worker, a module (the orchestrator included) or the workbench never can: the receipt and the approval are ' +
        'unsigned, and the sealing and every write of the authority directory live in that module alone (journal, ' +
        '§172), so a consumer that imported it could certify itself. Only the scenarios of the sandbox package, of ' +
        'Plan and of the root may import it. Its one companion in production is the issuer of the receipts of the ' +
        'gates (stage-issuer.ts, journal §333), which writes the authority directory through it.',
      severity: 'error',
      from: {
        pathNot: [
          '^tools/plan/src/infrastructure/admission\\.ts$',
          '^packages/sandbox/src/stage-issuer\\.ts$',
          '^packages/sandbox/features/',
          '^tools/plan/features/',
          '^features/',
        ],
      },
      to: { path: '^packages/sandbox/src/step-admission-issuer\\.ts$' },
    },
    {
      name: 'stage-issuer-only-from-the-gates',
      comment:
        'The issuer of the receipts of the gates (journal §333) records, in the authority directory of the host, the ' +
        'receipt of each document the operator accepted at the terminal: the intent and the specification, in the gate ' +
        'adapter of `npm run plan:spec` (tools/define/src/infrastructure/stage-gates.ts), and the Plan, behind ' +
        '`npm run plan -- approve`, in the issuing adapter of Plan. A session, a worker, a module or the code of Step ' +
        'that imported it could record a receipt for a document no one accepted, and Step and admission would take that ' +
        'document for an accepted one. Only the scenarios of the sandbox package, of Plan and of the root may import it.',
      severity: 'error',
      from: {
        pathNot: [
          '^tools/plan/src/infrastructure/admission\\.ts$',
          '^tools/define/src/infrastructure/stage-gates\\.ts$',
          '^packages/sandbox/features/',
          '^tools/plan/features/',
          '^features/',
        ],
      },
      to: { path: '^packages/sandbox/src/stage-issuer\\.ts$' },
    },
    {
      name: 'launcher-delivery-target-only-from-the-launcher-reader',
      comment:
        'A gate command of a delivery runs on the host, outside any sandbox, in a tree a session wrote: only the ' +
        'description the commit of the launcher records may declare one (docs/design/journal/152-la-cible-d-une-livraison.md). ' +
        'The reading of a description that can yield a gate, packages/sandbox/src/launcher-delivery-target.ts, is ' +
        'imported in production by two files only: the reader of the object store of the launcher, ' +
        'tools/deliver/src/infrastructure/launcher-target.ts, and packages/sandbox/src/delivery-target.ts, which gives ' +
        'every other caller (the admission of a Step among them) the reading of a description written on the host, ' +
        'whose schema holds no gate. A caller that imported the launcher reading for a file of the host could take a ' +
        'gate command from it. Only the scenarios of the sandbox package, of the delivery and of the root may import it.',
      severity: 'error',
      from: {
        pathNot: [
          '^tools/deliver/src/infrastructure/launcher-target\\.ts$',
          '^packages/sandbox/src/delivery-target\\.ts$',
          '^packages/sandbox/features/',
          '^tools/deliver/features/',
          '^features/',
        ],
      },
      to: { path: '^packages/sandbox/src/launcher-delivery-target\\.ts$' },
    },
    {
      name: 'sandbox-runtime-only-in-sandbox',
      comment:
        'srt (@anthropic-ai/sandbox-runtime) is reached only by packages/sandbox (platform-v3-srt.md, §6).',
      severity: 'error',
      from: { pathNot: '^packages/sandbox/' },
      to: { path: '(^|/)node_modules/@anthropic-ai/sandbox-runtime(/|$)' },
    },
  ],
  options: {
    // The dependencies installed at the root: a directory of that name under a source tree is followed like any other.
    doNotFollow: { path: '^node_modules/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    exclude: { path: '^(packages/[^/]+|data|gateway|services/[^/]+|modules/[^/]+|tools/[^/]+)/dist/' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'node', 'default'] },
  },
};
