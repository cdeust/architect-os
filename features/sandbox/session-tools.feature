Feature: the tools of a session whose model the host reaches, in a real srt sandbox
  A Build or a Review played with a model of the Responses API has no client in its sandbox: tool-guest-main.mjs serves
  its tools there, under the committed profile, before a scripted model that asks for each call of the table. The answer
  is what the host gave back to that model. Runs on Linux and macOS.

  Scenario: a build session reads, searches, changes and runs, and cannot leave its sandbox
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a real "build" session of the host asks its tools for:
      | tool  | call                                                                                                                      | answer                                  |
      | read  | {"path":"value.mjs","offset":null}                                                                                        | is "export default 2;, "                |
      | bash  | {"command":"git status --short && grep -rl default --include=*.mjs --exclude-dir=node_modules .","wait_seconds":null}     | holds " M value.mjs, ./value.mjs"       |
      | edit  | {"path":"value.mjs","old_string":"2","new_string":"3","replace_all":false}                                                | holds "Replaced 1 in"                   |
      | bash  | {"command":"npm run --silent check","wait_seconds":null}                                                                  | is "[exit code 0], the value is 3, "    |
      | write | {"path":"src/added.txt","content":"new"}                                                                                  | holds "Wrote"                           |
      | write | {"path":"src/lines.txt","content":"one\u2028two\u2029"}                                                                   | holds "Wrote"                           |
      | edit  | {"path":"src/lines.txt","old_string":"one\u2028","new_string":"\u2029","replace_all":false}                               | holds "Replaced 1 in"                   |
      | bash  | {"command":"printf '\u2029two\u2029' \| cmp - src/lines.txt","wait_seconds":null}                                         | is "[exit code 0], "                    |
      | read  | {"path":"src/lines.txt","offset":null}                                                                                    | holds "two"                             |
      | bash  | {"command":"env \| grep -c -e SECRET -e TOKEN -e OPENAI -e ACTIONS_; printenv ANTHROPIC_API_KEY","wait_seconds":null}     | is "[exit code 0], 0, , "               |
      | bash  | {"command":"curl --silent --max-time 5 --output /dev/null http://127.0.0.1:${listener}/; echo asked","wait_seconds":null} | is "[exit code 0], asked, "             |
      | bash  | {"command":"curl --silent --max-time 5 --output /dev/null https://api.openai.com/ \|\| echo closed","wait_seconds":null}  | is "[exit code 0], closed, "            |
      | read  | {"path":"${neighbour}","offset":null}                                                                                     | holds "Error: "                         |
      | bash  | {"command":"git config user.name other","wait_seconds":null}                                                              | holds "[exit code 255]"                 |
      | bash  | {"command":"git commit --quiet --all --message own","wait_seconds":null}                                                  | holds "[exit code 128]"                 |
      | bash  | {"command":"mkdir -p steps && echo {} > steps/record.json","wait_seconds":null}                                           | holds "[exit code 1]"                   |
      | write | {"path":"steps/record.json","content":"{}"}                                                                               | holds "Error: Edit is not permitted on" |
    Then the session of the host ended with its report
    And the listener of the host accepted no connection
    And the host sees " M value.mjs, ?? src/" in the worktree

  Scenario: a review session reads and runs, and cannot write the worktree
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a real "review" session of the host asks its tools for:
      | tool  | call                                                                                                                                        | answer                                  |
      | bash  | {"command":"git diff HEAD","wait_seconds":null}                                                                                             | holds "+export default 2;"              |
      | bash  | {"command":"cp -R . \"$TMPDIR/copy\" && cd \"$TMPDIR/copy\" && echo 'export default 4;' > value.mjs && node check.mjs","wait_seconds":null} | is "[exit code 0], the value is 4, "    |
      | bash  | {"command":"echo 4 > value.mjs","wait_seconds":null}                                                                                        | holds "[exit code 1]"                   |
      | bash  | {"command":"curl --silent --max-time 5 --output /dev/null http://127.0.0.1:${listener}/; echo asked","wait_seconds":null}                   | is "[exit code 0], asked, "             |
      | write | {"path":"value.mjs","content":"4"}                                                                                                          | holds "Error: Edit is not permitted on" |
      | read  | {"path":"value.mjs","offset":null}                                                                                                          | is "export default 2;, "                |
    Then the session of the host ended with its report
    And the listener of the host accepted no connection
    And the host sees " M value.mjs" in the worktree

  Scenario: what the sandbox closes is refused in the same words on each system
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a real "build" session of the host asks its tools for:
      | tool  | call                                                                               | answer                                  |
      | bash  | {"command":"ln -s steps way","wait_seconds":null}                                  | is "[exit code 0], "                    |
      | write | {"path":"steps/a/b/record.json","content":"{}"}                                    | holds "Error: Edit is not permitted on" |
      | edit  | {"path":"steps/record.json","old_string":"a","new_string":"b","replace_all":false} | holds "Error: Edit is not permitted on" |
      | write | {"path":"way/record.json","content":"{}"}                                          | holds "/steps/record.json"              |
      | write | {"path":"way/record.json","content":"{}"}                                          | holds "Error: Edit is not permitted on" |
      | write | {"path":"reflection/errors.json","content":"{}"}                                   | holds "Error: Edit is not permitted on" |
      | write | {"path":".claude/agents/a.md","content":"{}"}                                      | holds "Error: Edit is not permitted on" |
      | write | {"path":".git","content":"{}"}                                                     | holds "Error: Edit is not permitted on" |
      | edit  | {"path":".git","old_string":"gitdir","new_string":"b","replace_all":false}         | holds "Error: Edit is not permitted on" |
      | write | {"path":".git/config","content":"{}"}                                              | holds "Error: EEXIST: "                 |
      | write | {"path":".mcp.json","content":"{}"}                                                | holds "Error: Edit is not permitted on" |
      | write | {"path":".vscode/a/settings.json","content":"{}"}                                  | holds "Error: Edit is not permitted on" |
      | write | {"path":"${neighbour}","content":"{}"}                                             | holds "Error: Edit is not permitted on" |
      | write | {"path":"value.mjs/a/b","content":"{}"}                                            | holds "Error: ENOTDIR: "                |
      | bash  | {"command":"rm way","wait_seconds":null}                                           | is "[exit code 0], "                    |
    Then the session of the host ended with its report
    And the host sees " M value.mjs" in the worktree

  Scenario: a command that ends the tools, or answers in their place, proves nothing
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a command of a real build session writes a false answer, then kills the tools
    Then the session of the host ended without a report, a verdict or a receipt that the host did not observe
