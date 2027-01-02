Feature: no file the rule reads holds docker or colima outside a closed list (docs/design/platform-v3-srt.md, decisions 21 and 22)
  Claude uses SRT. Each explicit Docker adapter (§467 and §515)
  has its own closed launch policy and no network. The program that measured the cost of containers was removed with
  its script, because it started a virtual machine and pruned the whole daemon. The question is not which files can
  start a process (that has no closed answer in text), it is which files hold the words:

  - the words docker and colima, in any case and anywhere in a text (docker-compose and DOCKER_HOST hold one), appear in
    no file the rule reads outside the closed list below;
  - the files read are the regular files and the symbolic links git tracks or would track (not ignored), of any
    extension, shell scripts included; the text of a symbolic link is its target, read and not followed, which is what
    git stores for it;
  - left out, because nothing in the repository runs them (no script of the two package.json files and no workflow
    gives one to a shell or an interpreter): the Markdown files, the files under a results directory, and under steps/
    the texts given to a session (brief.md, scout.<name>.md) and the records (record.json), and the evidence of the
    specimen replays (packages/sandbox/specimens/evidence/: the stream of a session and what it read, hashed byte for byte
    by its line of results.jsonl, which a word cannot be removed from); every step.json is read,
    because it is the input the step tool runs (its checks[].command): its copy under steps/ is never run in place,
    since a published name is refused, but it can be run again from a copy;
  - the list is closed in both directions: a file outside it that holds a word is refused, and a listed file that is not
    in the tree or no longer holds a word is refused; each entry says why the word is there;
  - no script value of the package.json of the root nor of bench holds a word: package.json is not in the list, so the
    first rule already says it, and one scenario names it because it is the surface a reader runs.

  What a rule over text cannot see: a word assembled at run time, and a file of an excluded kind given to an interpreter.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: no script holds a container tool

    Scenario Outline: the committed <file> holds none in a script
      Given the text of the committed file "<file>"
      Then no script value of the text holds docker or colima

      Examples:
        | file              |
        | package.json      |
        | bench/package.json |

    Scenario Outline: a copy of <file> with <form> in a script is refused
      Given the text of the committed file "<file>"
      When the text "<anchor>" is replaced by "<command>"
      Then the only script of the text that holds docker or colima is "<script>"

      Examples:
        | form                           | file               | script           | anchor                                | command                                 |
        | a command alone                | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | docker system prune -af                 |
        | an assignment before it        | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | VM=1 docker run --rm node              |
        | a timer before it              | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | time docker build .                     |
        | a runner before it             | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | npx colima start                        |
        | a compound name                | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | docker-compose up                       |
        | an argv array in a program     | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | node -e spawn(['docker','info'])        |
        | the name in capitals           | package.json       | baseline:analyze | node --import tsx baseline/analyze.ts | DOCKER_HOST=x node y.js                 |
        | a script of bench              | bench/package.json | bench:bare | node src/bare-launch.mjs              | colima stop && node src/bare-launch.mjs |

  Rule: a symbolic link is read on a real tree

    Scenario: a real link whose target holds a word is read, not followed
      Given a temporary git tree, not committed, holding
        | bench/src/clean.ts | file | export {}; |
        | bench/src/link.ts  | link | ../docker/run.ts |
        | steps/new/record.json | link | colima |
        | docs/notes.md      | file | a note on Docker |
      Then the only file of that tree that the rule reads and that holds docker or colima is "bench/src/link.ts"

  Rule: no file outside the closed list holds docker or colima

    Background:
      Given the closed list of the files that may hold docker or colima
        | .github/claude-security-review/false-positive-filtering.txt    | identifies the isolated builder for reviewers |
        | .github/claude-security-review/scan-instructions.txt           | describes the isolation boundary to the reviewer |
        | baseline/overhead-analyze.ts                                   | labels the kept results of the measure of the overhead (docker configurations); it reads and writes files and starts nothing |
        | .github/workflows/openai-image.yml                             | exports the verified Linux ARM64 image on manual dispatch |
        | bench/docker/native-codex.mjs                                  | offline probe of the two production adapters (§467 and §515) |
        | docs/design/platform-v3.html                                   | the vision of 29 October 2026, before decisions 21 and 22, a dated record of the container design (Dockerfile trees, a Docker exposure), still cited by invariant A of platform-v3-srt.md (figure 1); it opens with a dated line (19 November 2026): since decisions 21 and 22 the platform has one means of isolation, srt, and no container, and what the page says of containers is history |
        | docs/diagrams/architecture/bricks/builder-docker.json          | the brick of that illustration that names the Codex builder in a Docker container: data the generator writes into the image, nothing runs it |
        | docs/diagrams/catalogue/build.svg                              | passive illustration of the catalogue, generated from docs/diagrams/architecture/: names Docker in visible and accessible labels; the architecture diagram validator restricts it to static shapes and local marker references |
        | docs/diagrams/overview.svg                                     | passive illustration of docs/pictures.md, generated from docs/diagrams/architecture/: the square of each brick carries the brick's title in its title and accessible label, and the title of builder-docker names the Codex builder in a Docker container; nothing runs it |
        | docs/diagrams/playbook.svg                                     | passive illustration of docs/pictures.md, generated from docs/diagrams/architecture/: the title and accessible label of each practice name its bricks, and the title of builder-docker names the Codex builder in a Docker container; nothing runs it |
        | features/arch/no-container-command.feature                     | this guard: it names the words it forbids and the poisoned copies |
        | features/descriptive/doc-paths.feature                         | prose: it says that two commits removed the first realisation and Docker |
        | features/repository/decision-surface.feature                   | checks that the decision surface includes the native client entry point |
        | features/repository/scan-areas.feature                         | verifies that the scan reads the guest entry point and the pinned image policy |
        | features/steps/decision-surface.ts                             | recognises the Dockerfile bound into the image identity |
        | features/steps/doc-paths.ts                                    | a comment of the step file of that feature, the same prose |
        | features/steps/no-container-command.ts                         | the step file of this guard: the pattern of the two words |
        | features/steps/workflows.ts                                   | checks the paths of the ARM64 image build and its offline guest test |
        | features/steps/view-links.ts                                   | checks the evidence link for the native agents |
        | packages/sandbox/docker/app-server.py                          | runs the native client inside the isolated Linux guest |
        | packages/sandbox/docker/arm64.json                             | pins the ARM64 image base and native client |
        | packages/sandbox/docker/build-image.py                         | builds and checks the guest on an ephemeral runner |
        | packages/sandbox/docker/codex-guest.py                         | validates the guest role and its worktree protocol |
        | packages/sandbox/docker/delta.py                               | refuses invalid guest deltas and oversized worktrees |
        | packages/sandbox/docker/isolation.json                         | immutable image reference for the rootless backend |
        | packages/sandbox/features/builder.feature                      | checks refusal of hard links in the private worktree with DOCKER_WORKTREE_ENTRY |
        | packages/sandbox/features/checkout-pass.feature                | names the Build panel in the journal and corrective pass examples |
        | packages/sandbox/features/codex-client.feature                 | names the two engines whose pinned client must serve the admitted models |
        | packages/sandbox/docker/portable.py                            | transfers the private volume and relays Requests over stdio |
        | packages/sandbox/features/docker-contract.feature              | exercises the confined Linux backend and its refusal cases |
        | packages/sandbox/features/docker-runtime.feature               | exercises guest inspection, relay and cleanup without starting a daemon |
        | packages/sandbox/features/docker-worktree.feature              | exercises staging and verification of guest worktree changes |
        | packages/sandbox/features/local-docker.feature                 | specifies workstation platform and policy refusals |
        | packages/sandbox/features/native-backends.feature              | tests the admitted backend and the native guest result protocol |
        | packages/sandbox/features/native-replay-series.feature         | names the engine of each series of observations, and the other one it must not count |
        | packages/sandbox/features/native-specimen-evidence.feature     | names the backend in prompt qualification examples |
        | packages/sandbox/features/pass-commit.feature                  | names the change collector used on the private copy |
        | packages/sandbox/features/step-change.feature                  | specifies which host results a corrective Build can cite |
        | packages/sandbox/features/step-record.feature                  | exercises recording a container builder with its frozen launch assets |
        | packages/sandbox/features/step-tool.feature                    | checks that the Step tool keeps the chosen backend for every session |
        | packages/sandbox/features/steps/admission-fixture.ts           | binds example admissions to the local backend |
        | packages/sandbox/features/steps/builder-container.ts           | supplies container protocol fixtures |
        | packages/sandbox/features/steps/builder.ts                     | checks container receipts and bounded event streams |
        | packages/sandbox/features/steps/checkout-pass.ts               | plays corrective passes with a scripted Build |
        | packages/sandbox/features/steps/docker-app-server.ts           | runs the guest program of packages/sandbox/docker/ with a client that a script plays |
        | packages/sandbox/features/steps/docker-contract.ts             | tests the closed launch arguments, process lifecycle and worktree changes |
        | packages/sandbox/features/steps/docker-portable.ts             | exercises the ARM64 controller with a simulated engine |
        | packages/sandbox/features/steps/docker-runtime.ts              | supplies the local daemon and process fixtures for the rootless backend |
        | packages/sandbox/features/steps/docker-worktree.ts             | tests snapshot boundaries and rejected guest deltas |
        | packages/sandbox/features/steps/local-docker.ts                | checks the host guard without opening a daemon |
        | packages/sandbox/features/steps/native-backends.ts             | exercises the host with a simulated container and real local relay |
        | packages/sandbox/features/steps/native-controller.ts           | checks a simulated ARM64 controller without a daemon or account |
        | packages/sandbox/features/steps/native-replay-series.ts        | plays a series of observations on each engine with a host that starts nothing |
        | packages/sandbox/features/steps/native-specimen-evidence.ts    | tests backend, client and prompt bindings of native replays |
        | packages/sandbox/features/steps/openai-account.ts              | tests refusal of a selected backend different from the one admitted |
        | packages/sandbox/features/steps/openai-builder.ts              | checks refused links and builder configuration |
        | packages/sandbox/features/steps/step-admission-issuer.ts       | checks the backend selected in the private runtime before issuance |
        | packages/sandbox/features/steps/step-admission.ts              | verifies the backend field in specimen evidence |
        | packages/sandbox/features/steps/step-change.ts                 | compares the review instructions for each environment |
        | packages/sandbox/features/steps/step-record.ts                 | checks container client evidence and the frozen host assets |
        | packages/sandbox/features/steps/step-tool.ts                   | tests preservation of the launch assets and backend in a Step |
        | packages/sandbox/src/builder.ts                                | names the backend in the native build result type |
        | packages/sandbox/src/docker-context.ts                         | supplies committed rules and review context while Git metadata stays outside Docker |
        | packages/sandbox/src/docker-contract.ts                        | defines the closed rootless launch contract including network denial |
        | packages/sandbox/src/docker-portable.ts                        | restricts the local Mac controller to a named Docker volume |
        | packages/sandbox/src/docker-runtime.ts                         | starts, inspects and removes only the per-run guest under that contract |
        | packages/sandbox/src/docker-worktree.ts                        | checks the worktree snapshot and the returned delta before applying changes |
        | packages/sandbox/src/index.ts                                  | exports the workstation platform guard |
        | packages/sandbox/src/local-docker.ts                           | refuses incompatible workstation platforms and settings |
        | packages/sandbox/src/native-specimen-evidence.ts               | binds the role, model, backend, pinned client and reviewed files to qualification evidence |
        | packages/sandbox/src/native-specimens-cli.ts                   | checks the local engine before qualification |
        | packages/sandbox/src/native-specimens.ts                       | checks the committed installation policy before sign-in |
        | packages/sandbox/src/openai-builder.ts                         | selects the admitted guest and checks its role and results |
        | packages/sandbox/src/openai-catalogue.ts                       | checks the local engine before catalogue access |
        | packages/sandbox/src/openai-sign-in.ts                         | checks the local engine before sign-in |
        | packages/sandbox/src/openai-step.ts                            | loads the selected backend and refuses a mismatch with the admission |
        | packages/sandbox/src/pass-commit.ts                            | names the change collector independent of the Git checks |
        | packages/sandbox/src/step-admission-issuer.ts                  | requires the local execution policy before admission |
        | packages/sandbox/src/step-admission.ts                         | validates the explicit native backend in receipts |
        | packages/sandbox/src/step-change.ts                            | tells the reviewer when the guest has no installed dependencies |
        | packages/sandbox/src/step-record.ts                            | checks native backend and client evidence in the recorded session |
        | packages/sandbox/src/step-tool.ts                              | freezes the native guest assets and checks the backend against the proof |
        | rattle/surface.json                                            | lists the exact sources included in the decision proof |
        | rattle/weakened/docker-network.patch                           | negative witness for the proof that a guest has no network |
        | scripts/plan-grounded.mjs                                      | checks the OpenAI platform before account preflight |
        | tools/plan/features/admit.feature                              | exercises the explicit backend argument at native specimen admission |
        | tools/plan/features/feature-request.feature                    | checks the exact refusal when a local runtime is missing |
        | tools/plan/features/steps/admit.ts                             | checks the native specimen usage and selected backend |
        | tools/plan/src/feature-request.ts                              | checks the local platform for the OpenAI route |
        | tools/plan/src/main.ts                                         | lists the single supported local backend in the admission usage |
        | tools/watch/scans.json                                         | assigns the rootless backend directory to the isolation scan |
      And the files of the tree that the rule reads

    Scenario: the files of the tree hold a word only inside the list
      Then no file outside the closed list holds docker or colima

    Scenario: every file of the list is in the tree
      Then every file of the closed list is in the tree

    Scenario: every file of the list holds a word
      Then every file of the closed list holds docker or colima

    Scenario Outline: a new file with <form> is refused for its own path
      When the file "<path>" is added holding "<text>"
      Then the only file outside the closed list that holds docker or colima is "<path>"

      Examples:
        | form                      | path                | text                                  |
        | a word in an argv array   | bench/src/new.ts    | run('docker', ['info']);              |
        | a shell script            | scripts/new.sh      | docker system prune -af               |
        | the word in upper case    | baseline/new.ts     | const vm = 'COLIMA';                  |
        | a word in a data file     | deploy/new.json     | runner=docker                         |
        | another illustration      | docs/other.svg      | <text>Docker</text>                   |

    Scenario Outline: a new <kind> that holds a word is not read
      When the file "<path>" is added holding "docker run"
      Then no file outside the closed list holds docker or colima

      Examples:
        | kind                        | path                          |
        | Markdown file               | docs/new.md                   |
        | file under a results folder | bench/results/new.jsonl       |
        | record of a step            | steps/new/record.json         |
        | text given to a session     | steps/new/scout.q.md          |
        | evidence of a replay        | packages/sandbox/specimens/evidence/rNew.scout-anchor.claude-sonnet-5-5.json |

    Scenario Outline: a step.json that holds a word is refused for its own path
      When the file "<path>" is added holding "{\"checks\":[{\"command\":[\"docker\",\"info\"]}]}"
      Then the only file outside the closed list that holds docker or colima is "<path>"

      Examples:
        | path                 |
        | steps/new/step.json  |

    Scenario: an entry added to the list that is not in the tree is refused
      When the entry "bench/src/gone.ts" is added to the closed list
      Then the only entry of the closed list that is not in the tree is "bench/src/gone.ts"

    Scenario: a listed file that is removed is refused
      When the file "baseline/overhead-analyze.ts" is removed
      Then the only entry of the closed list that is not in the tree is "baseline/overhead-analyze.ts"

    Scenario: a listed file emptied of the word is refused
      When the file "features/steps/doc-paths.ts" is rewritten to hold "export {};"
      Then the only entry of the closed list that holds neither docker nor colima is "features/steps/doc-paths.ts"
