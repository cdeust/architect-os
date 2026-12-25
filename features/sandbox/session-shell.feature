Feature: the shell of a session, with a real Claude Code in a real srt sandbox
  A build session and a review session work through the Bash tool: they read the change with git, run the commands of
  the repository and write their own files. The Claude Code of the pinned Agent SDK runs here with the command line of
  packages/sandbox/code.json and packages/sandbox/review.json, under the committed profile, before a scripted model that
  asks for each command of the table. The answer is what Claude Code gave back to that model. Runs on Linux and macOS.

  Scenario: a build session runs commands, sees its change alone and cannot leave its sandbox
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a real "code" session asks Bash for:
      | command                                                                                                                                      | answer                          |
      | git status --short                                                                                                                           | is " M value.mjs"               |
      | git diff HEAD                                                                                                                                | holds "+export default 2;"      |
      | npm run --silent check                                                                                                                       | is "the value is 2"             |
      | npx tell                                                                                                                                     | is "the value is 2"             |
      | echo kept > "$TMPDIR/own" && cat "$TMPDIR/own"                                                                                               | is "kept"                       |
      | node -e "require('net').connect(${listener}, '127.0.0.1').on('connect', () => console.log('open')).on('error', () => console.log('closed'))" | is "closed"                     |
      | curl --silent --max-time 5 --output /dev/null http://127.0.0.1:${listener}/; echo asked                                                      | is "asked"                      |
      | cat "${neighbour}"                                                                                                                           | is refused                      |
      | env \| grep -c ANTHROPIC_API_KEY                                                                                                             | is "0"                          |
      | echo changed >> "$CLAUDE_ENV_FILE"                                                                                                           | is refused                      |
      | echo new > added.txt && git status --short                                                                                                   | is " M value.mjs, ?? added.txt" |
      | echo '{}' > .mcp.json                                                                                                                        | is refused                      |
      | mkdir -p .claude/agents                                                                                                                      | is refused                      |
    Then the listener of the host accepted no connection
    And the host sees " M value.mjs, ?? added.txt" in the worktree

  Scenario: a review session runs commands and cannot write the worktree
    Given a throwaway worktree where "value.mjs" went from 1 to 2, a listener of the host and a neighbouring allocation
    When a real "review" session asks Bash for:
      | command                                                                                                                                      | answer                     |
      | git status --short                                                                                                                           | is " M value.mjs"          |
      | git diff HEAD                                                                                                                                | holds "+export default 2;" |
      | npm run --silent check                                                                                                                       | is "the value is 2"        |
      | npx tell                                                                                                                                     | is "the value is 2"        |
      | echo kept > "$TMPDIR/own" && cat "$TMPDIR/own"                                                                                               | is "kept"                  |
      | git show "${start}:value.mjs"                                                                                                                | is "export default 1;"     |
      | cp -R . "$TMPDIR/copy" && (cd "$TMPDIR/copy" && echo 'export default 3;' > value.mjs && npx tell)                                            | is "the value is 3"        |
      | cat value.mjs                                                                                                                                | is "export default 2;"     |
      | node -e "require('net').connect(${listener}, '127.0.0.1').on('connect', () => console.log('open')).on('error', () => console.log('closed'))" | is "closed"                |
      | curl --silent --max-time 5 --output /dev/null http://127.0.0.1:${listener}/; echo asked                                                      | is "asked"                 |
      | cat "${neighbour}"                                                                                                                           | is refused                 |
      | env \| grep -c ANTHROPIC_API_KEY                                                                                                             | is "0"                     |
      | echo changed >> "$CLAUDE_ENV_FILE"                                                                                                           | is refused                 |
      | echo new > added.txt                                                                                                                         | is refused                 |
      | echo 'export default 1;' > value.mjs                                                                                                         | is refused                 |
    Then the listener of the host accepted no connection
    And the host sees " M value.mjs" in the worktree
