Feature: No subprocess of the session of the @claude bot sees the token of the job or of the app
  The playbook refuses the forge's token to the commands an agent runs (journal §192, NP-14 of the comparison). A real
  Claude Code, the binary of the pinned Agent SDK, is started with the arguments and the environment that
  .github/claude/prepare.py builds, from a runner whose environment holds the job's token, the token of the Claude app
  as the former action passed it, the request of the identity token and the runtime token; a scripted model asks a
  shell to write its environment. The session of the bot offers no shell; the probe gives the same session one, the
  one subprocess a model could ask for, to read what it inherits.

  Scenario: the session of the @claude bot leaves no token of the runner to a subprocess
    When a real Claude Code is started as prepare.py starts the session of the @claude bot, from a runner that holds every token
    Then the model was offered no shell, and the shell of the probe saw no token of the job, of the app or of the model

  # What CLAUDE_CODE_SUBPROCESS_ENV_SCRUB removes in the pinned binary (2.1.326), given the variables directly. The list
  # of the binary names these; GITHUB_TOKEN and GH_TOKEN are not in it, and on macOS, measured on 8 December 2026, they
  # reached the subprocess: the bot's environment is therefore written whole, and the scrub is a second line.
  Scenario: the scrub of subprocesses removes the identity token's request, the runtime token and the app token as the action passed it
    When a real Claude Code under the scrub of subprocesses is given every token of the runner in its own environment
    Then a subprocess of the session sees none of these variables:
      | ACTIONS_ID_TOKEN_REQUEST_TOKEN |
      | ACTIONS_ID_TOKEN_REQUEST_URL   |
      | ACTIONS_RUNTIME_TOKEN          |
      | OVERRIDE_GITHUB_TOKEN          |
      | DEFAULT_WORKFLOW_TOKEN         |
      | ANTHROPIC_API_KEY              |
