Feature: which forge token a subprocess of a Claude session in CI can see
  Journal §220, gap C-6, brick `subprocess-token`. The playbook denies GITHUB_TOKEN to sandboxed commands (p. 42,
  l. 1358). The action puts the token it is given in GITHUB_TOKEN and GH_TOKEN of Claude Code and gives it by name to
  its own MCP servers; CLAUDE_CODE_SUBPROCESS_ENV_SCRUB leaves both names (docs/infrastructure.md). What holds is
  therefore which token each job of a model has, and which subprocess its session may start: the two reviews hold a
  token that reads and can start none (no shell, every hook off, no MCP server); the @claude bot now reads only, starts
  no shell, and retains only managed hooks. Its publisher holds no identity token and runs no model (§248). The
  diagnosis of the control bands (§406) reads the runs of the gate: its shell starts `gh run view` alone, held by a
  managed guard, with a token that reads. These lists describe committed inputs. What a subprocess is given on GitHub
  is said by each run of the bot (§439): its settings empty the two names, a witness that the session starts writes the
  names of the variables that hold a forge token, and the run publishes nothing unless it named none
  (features/integration/review-restriction.feature runs both in a real Claude Code).

  Scenario: the jobs that run a model, with their token and the subprocesses their session may start
    Then the jobs that run a model, their token and the subprocesses their session may start are exactly:
      | bands.yml                  | diagnose        | actions:read contents:read                      | gh run view alone | managed, empty environment | none |
      | claude-review.yml          | review          | contents:read pull-requests:read                | denied            | off                        | none |
      | claude-security-review.yml | security-review | contents:read pull-requests:read                | denied            | off                        | none |
      | claude.yml                 | claude          | contents:read issues:read pull-requests:read    | denied            | managed, empty environment, one witness without the token | none |
      | codebase-scan-part.yml     | scan            | actions:read contents:read security-events:read | denied            | off                        | none |
      | codebase-scan-report.yml   | validate        | actions:read contents:read                      | denied            | off                        | none |
      | live.yml                   | diagnose        | actions:read contents:read                      | denied            | off                        | none |
      | oncall.yml                 | draft           | contents:read issues:read                       | denied            | off                        | none |

  Scenario: in the files that run a model, the jobs that may write on the forge
    Every publisher and signer is a separate job without a model.
    Then in the files that run a model, the jobs that may write on the forge, and whether they run it, are exactly:
      | bands.yml                  | revert   | contents             | no |
      | bands.yml                  | rollback | contents deployments | no |
      | bands.yml                  | report   | issues               | no |
      | bands.yml                  | explain  | issues               | no |
      | bands.yml                  | returned | issues               | no |
      | claude-review.yml          | publish  | pull-requests        | no |
      | claude-review.yml          | attest   | attestations         | no |
      | claude-security-review.yml | publish  | pull-requests        | no |
      | claude.yml                 | publish  | contents issues      | no |
      | codebase-scan-part.yml     | report   | security-events      | no |
      | codebase-scan-report.yml   | publish  | security-events      | no |
      | live.yml                   | report   | issues               | no |
      | live.yml                   | explain  | issues               | no |
      | oncall.yml                 | rollback | contents deployments | no |
      | oncall.yml                 | confirm  | issues               | no |
      | oncall.yml                 | learn    | contents             | no |

  Scenario Outline: a tree <kind> is refused
    Then a tree <kind> is refused by the lists of the tokens of a model

    Examples:
      | kind                                               |
      | whose review job may write a comment               |
      | whose security review job may write contents       |
      | whose review turns hooks on                        |
      | whose review allows the shell                      |
      | whose review loads MCP servers                     |
      | whose bot can write on the forge                   |
      | whose bot loads the commit server                  |
      | whose bot is in tag mode                           |
      | whose bot allows the shell                         |
      | whose bot hook inherits the environment            |
      | whose bot hook runs through a shell                |
      | whose bot leaves the forge token to what it starts |
      | whose bot empties one of the two names             |
      | whose bot has no witness                           |
      | whose bot lets other hooks run                     |
      | whose diagnosis may write contents                 |
      | whose diagnosis has no guard of the shell          |
      | whose diagnosis guards another tool than the shell |
      | whose diagnosis goes on when its guard fails       |
      | whose diagnosis guard inherits the environment     |
      | whose revert job runs the model                    |
      | with a .mcp.json at its root                       |
      | whose publish job runs the model                   |
      | whose attest job may write contents                |

  Scenario Outline: a session that gives its subprocesses <variable> set to "<value>" is <answer>
    The witness names the variable and never says its value, in its file or in the log of the run.
    When a session of the bot gives its subprocesses "<variable>" set to "<value>"
    Then the witness names <names>, and the run is <answer>

    Examples:
      | variable                | value                                    | names                   | answer    |
      | GH_TOKEN                |                                          | nothing                 | let on    |
      | GITHUB_TOKEN            |                                          | nothing                 | let on    |
      | RUNNER_NAME             | a runner of ghs                          | nothing                 | let on    |
      | GH_TOKEN                | of-a-shape-to-come                       | GH_TOKEN                | stopped   |
      | GITHUB_TOKEN            | of-a-shape-to-come                       | GITHUB_TOKEN            | stopped   |
      | GH_ENTERPRISE_TOKEN     | of-a-shape-to-come                       | GH_ENTERPRISE_TOKEN     | stopped   |
      | GITHUB_ENTERPRISE_TOKEN | of-a-shape-to-come                       | GITHUB_ENTERPRISE_TOKEN | stopped   |
      | ANOTHER_NAME            | ghp_planted                              | ANOTHER_NAME            | stopped   |
      | ANOTHER_NAME            | gho_planted                              | ANOTHER_NAME            | stopped   |
      | ANOTHER_NAME            | ghu_planted                              | ANOTHER_NAME            | stopped   |
      | ANOTHER_NAME            | ghs_planted                              | ANOTHER_NAME            | stopped   |
      | ANOTHER_NAME            | ghr_planted                              | ANOTHER_NAME            | stopped   |
      | ANOTHER_NAME            | github_pat_planted                       | ANOTHER_NAME            | stopped   |
      | A_REMOTE                | https://x-access-token:ghs_pl@github.com | A_REMOTE                | stopped   |

  Scenario: a session whose witness did not run is stopped, and not taken for one that saw nothing
    When the witness of a session of the bot did not run
    Then the run is stopped, since nobody said what a subprocess was given

  Scenario Outline: the owner request with <case> is <result>
    Run the two workflow entry points with a local, in-memory forge that only records JSON.
    Then the bot proposes and publishes "<case>" and the outcome is "<result>"

    Examples:
      | case                            | result                 |
      | answer only                     | published as expected  |
      | hundred files                   | published as expected  |
      | file of 300 kB                  | published as expected  |
      | answer of 200000 characters     | published as expected  |
      | two replacements                | published as expected  |
      | issue creation                  | published as expected  |
      | file that nobody reads          | published as expected  |
      | default branch with a slash     | published as expected  |
      | run without a commit            | refused before asking  |
      | file that GitHub does not list  | refused before asking  |
      | terminal control characters     | refused before asking  |
      | closed request                  | refused before writing |
      | changed audience                | refused before writing |
      | different owner                 | refused before writing |
      | edited request                  | refused before writing |
      | different run                   | refused before writing |
      | non-default base                | refused before writing |
      | protected branch                | refused before writing |
      | foreign repository              | refused before writing |
      | fresh default branch            | refused before writing |
      | head moved after reading        | refused before writing |
      | wrong binding                   | refused before writing |
      | unknown field                   | refused before writing |
      | ambiguous source                | refused before writing |
      | overlapping edits               | refused before writing |
      | missing source                  | refused before writing |
      | hidden control file             | refused before writing |
      | executable file                 | refused before writing |
      | incomplete tree                 | refused before writing |
      | commit of another name          | refused before writing |
      | tree without a name             | refused before writing |
      | issue branch of another name    | refused before writing |
      | issue branch at another commit  | refused before writing |
      | review label                    | refused before writing |
      | empty answer                    | refused before writing |
      | credential between two comments | refused before writing |
      | duplicate key                   | refused before writing |
      | missing result                  | refused before writing |
      | different actor                 | refused before writing |
      | changed title                   | refused before writing |
      | file deletion                   | refused before writing |
      | incomplete text                 | refused before writing |
      | source unchanged                | refused before writing |
      | independent ranges              | published as expected  |
      | issue assignment                | published as expected  |
      | issue unknown destination       | refused before writing |
      | issue invalid change            | refused before writing |
      | stale at commit                 | refused before writing |
