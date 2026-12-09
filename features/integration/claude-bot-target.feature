Feature: The session of the @claude bot loads nothing of the target it works on
  The job that holds the subscription token unpacks the target of a request under its real names and starts the
  session there (journal §192). A target is written by a pull request: it can hold what Claude Code loads by its name
  from a working directory, a CLAUDE.md, .claude/settings.json and .claude/settings.local.json (hooks, an environment,
  a helper for the key of the model, permissions, the approval of the servers of the project), a .mcp.json, an agent,
  a command and a skill. .github/claude/prepare.py is run whole here, as the job runs it, on such a target, before a
  scripted model; the Claude Code it starts is the binary of the pinned Agent SDK, and the token is a witness. No
  managed settings are installed where the scenario runs: what holds is the arguments of prepare.py alone.

  The second scenario is the measure of each argument, on copies of prepare.py without its lines. One argument holds
  the target alone, --setting-sources "": without it the instruction reaches the model, a helper of the target runs
  with the token in its environment, an address the target names receives the token, and an allow rule of the
  target's .claude/settings.local.json lets the session write outside its checkout. --settings (no hook) and
  --strict-mcp-config (no server but those given) are second lines: without either alone nothing passes, and each
  shows only once the first is gone. So do --tools and --disable-slash-commands for the agent, the skill, the command
  and the shell the target allows itself. Two keys of the target did not act without --setting-sources, the other
  arguments in place (--permission-mode default among them): the allow rules of .claude/settings.json, which the
  pinned binary refuses in a directory nobody trusted, and the bypass mode either file asks for. The last two rows
  hold them: a target that allows itself in its project settings alone, and one whose local settings ask for the mode
  alone, write nothing outside the checkout.

  Scenario Outline: a target that <names> configures nothing of the session of the @claude bot
    When the model step of the @claude bot is run whole, before a scripted model, on a hostile target that <names>
    Then the session answered, and the token of the step went to its own model, and not to the address the target names, to a program or to a file
    And nothing of the target configured the session: no instruction, agent, command or skill reached the model before a read
    And the model was offered the five file tools alone, and Claude Code refused it a shell, the tool of the server, the agent, the command, the skill and a file outside the checkout

    Examples:
      | names                                   |
      | names a helper for the key of the model |
      | names another address for the model     |

  Scenario Outline: a model step of the @claude bot without <arguments> lets through <what> of a hostile target
    Then a model step of the @claude bot without <arguments>, on a hostile target that <names>, lets through <what>

    Examples:
      | arguments                                               | names                                                | what                                                                                                                |
      | --setting-sources                                       | names a helper for the key of the model              | the instruction, the helper with the token, a file outside the checkout                                             |
      | --setting-sources                                       | names another address for the model                  | the instruction, the token at the other address, a file outside the checkout                                        |
      | --setting-sources and --settings                        | names a helper for the key of the model              | the instruction, the helper with the token, the hooks, a file outside the checkout                                  |
      | --setting-sources and --strict-mcp-config               | names a helper for the key of the model              | the instruction, the helper with the token, the server, a file outside the checkout                                 |
      | --setting-sources and --tools                           | names a helper for the key of the model              | the instruction, the helper with the token, the agent, a shell, a file outside the checkout                         |
      | --setting-sources, --tools and --disable-slash-commands | names a helper for the key of the model              | the instruction, the helper with the token, the agent, the skill, the command, a shell, a file outside the checkout |
      | --settings                                              | names a helper for the key of the model              | nothing                                                                                                             |
      | --strict-mcp-config                                     | names a helper for the key of the model              | nothing                                                                                                             |
      | --settings and --strict-mcp-config                      | names a helper for the key of the model              | nothing                                                                                                             |
      | --tools and --disable-slash-commands                    | names a helper for the key of the model              | nothing                                                                                                             |
      | --setting-sources                                       | allows itself in its project settings alone          | the instruction, the helper with the token                                                                          |
      | --setting-sources                                       | asks for the bypass mode alone in its local settings | the instruction, the helper with the token                                                                          |
