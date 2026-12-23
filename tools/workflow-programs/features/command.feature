Feature: The entry of the programs of the merge chain (composition root and entry point)
  A step of pipeline-after-merge.yml runs `node tools/workflow-programs/src/cli.ts resolve|verdict|merge` with the Node
  of the pin, from the checkout of the trusted commit, before any install. The entry takes exactly one operand, the
  name of a program; any other list is refused with 2 before anything is read. The real dependencies are Node's fetch,
  gh, the files of the runner and the two streams. features/arch/workflow-programs-entry.feature starts the entry as
  the workflow starts it; a child process kills no mutant, so what it decides is judged here and in programs.feature.

  Scenario Outline: the entry refuses the operands <operands> before anything is read
    When the programs are started in process with the operands "<operands>"
    Then the programs end with 2, printing "(none)" and "workflow-programs: USAGE resolve | verdict | merge\n"

    Examples:
      | operands        |
      | (none)          |
      | release         |
      | toString        |
      | resolve resolve |

  Scenario Outline: the entry starts the program <operand>, which fails without the variables of its step
    When the programs are started in process with the operands "<operand>"
    Then the programs end with 1, printing "(none)" and "<error>\n"

    Examples:
      | operand | error                                          |
      | resolve | post-merge: the step sets no GITHUB_EVENT_PATH |
      | verdict | verdict: GH_TOKEN is required                  |
      | merge   | merge: GH_TOKEN is required                    |

  Scenario: the real dependencies read and append to the files of the runner, print on its streams, and call GitHub and gh
    When the real dependencies are built for a step with the environment '{"GITHUB_REPOSITORY":"o/r"}'
    Then they are:
      """
      {
        "operands": ["merge"],
        "environment": { "GITHUB_REPOSITORY": "o/r" },
        "rest": true,
        "answer": { "ok": true },
        "asked": ["https://api.github.com/x Bearer t0ken"],
        "read": "the event and more",
        "written": ["out a line\n", "err an error\n"],
        "decided": "stale",
        "verified": [1],
        "repository": "o/r",
        "gh": ["gh"]
      }
      """

  Scenario: a step that sets no repository gives gh none, and gh refuses it
    When the real dependencies are built for a step with the environment '{}'
    Then they are:
      """
      {
        "operands": ["merge"],
        "environment": {},
        "rest": true,
        "answer": { "ok": true },
        "asked": ["https://api.github.com/x Bearer t0ken"],
        "read": "the event and more",
        "written": ["out a line\n", "err an error\n"],
        "decided": "stale",
        "verified": [1],
        "repository": "",
        "gh": ["gh"]
      }
      """
