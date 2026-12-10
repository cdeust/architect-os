Feature: which forge token a subprocess of a Claude session in CI can see
  Journal §220, gap C-6, brick `subprocess-token`. The playbook denies GITHUB_TOKEN to sandboxed commands (p. 42,
  l. 1358). The action puts the token it is given in GITHUB_TOKEN and GH_TOKEN of Claude Code and gives it by name to
  its own MCP servers; CLAUDE_CODE_SUBPROCESS_ENV_SCRUB leaves both names (docs/infrastructure.md). What holds is
  therefore which token each job of a model has, and which subprocess its session may start: the two reviews hold a
  token that reads and can start none (no shell, every hook off, no MCP server); the @claude bot holds the job's write
  token, starts no shell, runs only its managed guard under an empty environment, and loads no server of the project,
  but the action's servers hold that token: the finding of §220, open until a model job that reads and a publish job
  without a model. Each list is derived from the committed workflows, settings and root; a broken copy changes it.

  Scenario: the jobs that run a model, with their token and the subprocesses their session may start
    Then the jobs that run a model, their token and the subprocesses their session may start are exactly:
      | claude-review.yml          | review          | contents:read id-token:write pull-requests:read                         | denied | off                        | none                                |
      | claude-security-review.yml | security-review | contents:read id-token:write pull-requests:read                         | denied | off                        | none                                |
      | claude.yml                 | claude          | actions:read contents:write id-token:write issues:write pull-requests:write | denied | managed, empty environment | the action's, given the job's token |

  Scenario: in the files that run a model, the jobs that may write on the forge
    The reviews publish and sign in jobs without a model; the bot writes in the job of its model, the finding.
    Then in the files that run a model, the jobs that may write on the forge, and whether they run it, are exactly:
      | claude-review.yml          | publish | pull-requests                | no  |
      | claude-review.yml          | attest  | attestations                 | no  |
      | claude-security-review.yml | publish | pull-requests                | no  |
      | claude.yml                 | claude  | contents issues pull-requests | yes |

  Scenario Outline: a tree <kind> is refused
    Then a tree <kind> is refused by the lists of the tokens of a model

    Examples:
      | kind                                          |
      | whose review job may write a comment          |
      | whose security review job may write contents  |
      | whose review turns hooks on                   |
      | whose review allows the shell                 |
      | whose review loads MCP servers                |
      | whose bot allows the shell                    |
      | whose bot hook inherits the environment       |
      | whose bot hook runs through a shell           |
      | whose bot lets other hooks run                |
      | with a .mcp.json at its root                  |
      | whose publish job runs the model              |
      | whose attest job may write contents           |
