Feature: Architecture guard (dependency-cruiser)
  The guard of `npm run arch` is green on the tree and red on each kind of violation. Each fixture is a temporary
  file that breaks exactly one architecture rule. A new rule in .dependency-cruiser.cjs adds a row here.

  Scenario: the architecture guard is green on the real tree
    Given no architecture fixture file is left over
    When the architecture guard runs
    Then the architecture guard reports no violation

  Scenario: the architecture guard catches every kind of violation on temporary fixtures, then is green again once they are removed
    Given no architecture fixture file is left over
    And these temporary architecture fixtures exist:
      | file                                                    | code                                                      | rule                                          |
      | gateway/src/domain/zz-fixture-domain.ts                 | import '../infrastructure/in-memory.js';                  | domain-imports-only-domain-and-contracts      |
      | gateway/src/application/zz-fixture-application.ts       | import '../infrastructure/in-memory.js';                  | application-imports-only-domain               |
      | gateway/src/infrastructure/zz-fixture-infrastructure.ts | import '../presentation/mcp-server.js';                   | infrastructure-imports-domain-application     |
      | gateway/src/presentation/zz-fixture-presentation.ts     | import '../domain/errors.js';                             | presentation-imports-application              |
      | gateway/src/application/zz-fixture-root.ts              | import '../main.js';                                      | composition-root-is-not-imported-by-layers    |
      | gateway/src/application/zz-fixture-cross.ts             | import '../../../data/src/domain/ports.js';               | no-import-between-components                  |
      | gateway/src/application/zz-fixture-pg.ts                | import 'pg';                                              | pg-only-in-data-infrastructure                |
      | gateway/src/infrastructure/zz-fixture-sdk.ts            | import '@anthropic-ai/claude-agent-sdk';                  | agent-sdk-only-in-worker                      |
      | tools/define/src/application/zz-fixture-mcp.ts         | import '@modelcontextprotocol/sdk/client/index.js';      | mcp-sdk-only-in-presentation-and-infrastructure |
      | gateway/src/domain/zz-fixture-mcp.ts                    | import '@modelcontextprotocol/sdk/server/mcp.js';         | mcp-sdk-only-in-presentation-and-infrastructure |
      | services/memory/worker/zz-fixture-mcp.ts                | import '@modelcontextprotocol/sdk/client/index.js';       | mcp-sdk-only-in-presentation-and-infrastructure |
      | packages/contracts/src/zz-fixture-contracts.ts          | import '../../../gateway/src/domain/ports.js';            | contracts-has-no-component-dependency         |
      | gateway/src/infrastructure/zz-fixture-spawn.ts          | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | modules/memory/src/infrastructure/zz-fixture-spawn.ts  | import 'child_process';                                   | child-process-only-in-sandbox                 |
      | tools/test-gate/src/infrastructure/zz-fixture-spawn.ts | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | tools/deliver/src/infrastructure/zz-fixture-spawn.ts   | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | plugins/architect-os/lib/zz-fixture-spawn.mjs          | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | modules/memory/src/domain/zz-fixture-sandbox.ts        | import '@architect-os/sandbox';                           | domain-imports-only-domain-and-contracts      |
      | modules/memory/src/application/zz-fixture-sandbox.ts   | import '@architect-os/sandbox';                           | application-imports-only-domain               |
      | tools/test-gate/src/domain/zz-fixture-domain.ts         | import '../infrastructure/git.js';                        | domain-imports-only-domain-and-contracts      |
      | gateway/src/infrastructure/zz-fixture-srt.ts            | import '@anthropic-ai/sandbox-runtime';                   | sandbox-runtime-only-in-sandbox               |
      | modules/broker/src/domain/zz-fixture-sandbox.ts         | import '@architect-os/sandbox';                           | domain-imports-only-domain-and-contracts      |
      | modules/broker/src/domain/zz-fixture-mcp.ts             | import '@modelcontextprotocol/sdk/server/mcp.js';         | mcp-sdk-only-in-presentation-and-infrastructure |
      | modules/broker/src/main-fixture/zz-fixture-mcp.ts       | import '@modelcontextprotocol/sdk/server/stdio.js';       | mcp-sdk-only-in-presentation-and-infrastructure |
      | modules/broker/src/application/zz-fixture-cross.ts      | import '../../../../data/src/domain/ports.js'; | no-import-between-components                  |
      | modules/broker/src/infrastructure/zz-fixture-spawn.ts   | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | data/src/domain/zz-fixture-mcp.ts                       | import '@modelcontextprotocol/sdk/server/mcp.js';         | mcp-sdk-only-in-presentation-and-infrastructure |
      | data/src/application/zz-fixture-mcp.ts                  | import '@modelcontextprotocol/sdk/server/stdio.js';       | mcp-sdk-only-in-presentation-and-infrastructure |
      | tools/runtime/src/domain/zz-fixture-domain.ts           | import '#runtime/infrastructure/policy-file.js';          | domain-imports-only-domain-and-contracts      |
      | tools/runtime/src/application/zz-fixture-application.ts | import '#runtime/infrastructure/node-runtime-filesystem.js'; | application-imports-only-domain            |
      | tools/runtime/src/infrastructure/zz-fixture-root.ts     | import '#runtime/main.js';                                | composition-root-is-not-imported-by-layers    |
      | tools/loop/src/infrastructure/zz-fixture-runner.ts      | import '@architect-os/sandbox';                           | loop-launches-nothing                         |
      | tools/loop/features/steps/zz-fixture-git.ts             | import '@architect-os/sandbox/git-closed';                | loop-launches-nothing                         |
      | tools/runtime/src/infrastructure/zz-fixture-spawn.ts    | import 'node:child_process';                              | child-process-only-in-sandbox                 |
      | tools/runtime/src/application/zz-fixture-cross.ts       | import '../../../deliver/src/domain/ports.js';            | no-import-between-components                  |
      | tools/workflow-programs/src/domain/zz-fixture-domain.ts | import '#workflow-programs/infrastructure/rest-forge.js'; | domain-imports-only-domain-and-contracts      |
      | tools/workflow-programs/src/application/zz-fixture-application.ts | import '#workflow-programs/infrastructure/memory-forge.js'; | application-imports-only-domain |
      | tools/workflow-programs/src/infrastructure/zz-fixture-root.ts | import '#workflow-programs/main.js';                  | composition-root-is-not-imported-by-layers    |
      | tools/workflow-programs/src/infrastructure/zz-fixture-spawn.ts | import 'node:child_process';                         | child-process-only-in-sandbox                 |
      | tools/workflow-programs/src/application/zz-fixture-cross.ts | import '../../../runtime/src/domain/ports.js';          | no-import-between-components                  |
      | gateway/src/domain/node_modules/zz-fixture-hidden.ts    | import '../../infrastructure/in-memory.js';               | domain-imports-only-domain-and-contracts      |
      | packages/sandbox/src/zz-fixture-issuer.ts              | import './step-admission-issuer.js';                      | step-admission-issuer-only-from-the-issuing-host |
      | tools/plan/src/infrastructure/zz-fixture-issuer.ts     | import '@architect-os/sandbox/step-admission-issuer';     | step-admission-issuer-only-from-the-issuing-host |
      | tools/deliver/src/infrastructure/zz-fixture-launcher-target.ts | import '@architect-os/sandbox/launcher-delivery-target'; | launcher-delivery-target-only-from-the-launcher-reader |
      | tools/plan/src/infrastructure/zz-fixture-launcher-target.ts | import '@architect-os/sandbox/launcher-delivery-target'; | launcher-delivery-target-only-from-the-launcher-reader |
      | packages/sandbox/src/zz-fixture-launcher-target.ts | import './launcher-delivery-target.js'; | launcher-delivery-target-only-from-the-launcher-reader |
      | modules/orchestrator/src/infrastructure/zz-fixture-issuer.ts | import '../../../../packages/sandbox/src/step-admission-issuer.js'; | step-admission-issuer-only-from-the-issuing-host |
      | modules/orchestrator/features/steps/zz-fixture-issuer.ts | import '../../../../packages/sandbox/src/step-admission-issuer.js'; | step-admission-issuer-only-from-the-issuing-host |
      | gateway/src/infrastructure/zz-fixture-issuer.ts         | import '../../../packages/sandbox/src/step-admission-issuer.js'; | step-admission-issuer-only-from-the-issuing-host |
      | data/src/domain/zz-fixture-cycle-a.ts                   | import './zz-fixture-cycle-b.js';\nexport const a = 1;    | no-circular                                   |
      | data/src/domain/zz-fixture-cycle-b.ts                   | import './zz-fixture-cycle-a.js';\nexport const b = 1;    | no-circular                                   |
    When the architecture guard runs
    Then the architecture guard flags each fixture with its rule
    When the temporary architecture fixtures are removed
    And the architecture guard runs
    Then the architecture guard reports no violation
