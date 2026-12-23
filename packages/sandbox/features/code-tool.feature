Feature: the code tool of 1a.0, composed from code.json (host side, fake runner, fake proxy)
  `npm run code` runs claude under srt in the current worktree. code.ts only hands the process to runCodeTool;
  everything it does is here.

  Scenario: without a terminal, the session pipes stdio through the sandbox and ends with its exit code
    Given a code tool session with the session token "tok" and the arguments "-p hello"
    When I run the code tool with "piped text" on stdin
    Then the code tool exits with 0
    And the sandbox ran the profile "builder" in "/work" with the command of code.json, the system prompt and "-p hello"
    And the runner was given the proxy port "4321" and the session token "tok"
    And the code tool stdout is "piped text"
    And the code tool stderr is "sandbox stderr"
    And the code tool stdin is destroyed
    And the proxy was started with the options of code.json and the session token "tok"
    And the proxy was revoked then closed

  # expected because: « Pour l'opérateur, une panne qu'il ne peut pas diagnostiquer est un défaut de notre code » (journal 284) : la session nomme sur sa sortie d'erreur pourquoi le compte a refusé
  Scenario: the answers the proxy saw refused are named on the stderr of the session, the last with its reason, after the session ended
    Given a code tool session with the session token "tok" and the arguments "-p hello"
    And the proxy of the session saw 2 refused answers, the last read '400 invalid_request_error "Your credit balance is too low" request-id req_1'
    When I run the code tool with "piped text" on stdin
    Then the code tool exits with 0
    And the code tool stderr is "sandbox stderr" followed by the line 'architect-os auth proxy: 2 answers of this session refused; the last: 400 invalid_request_error "Your credit balance is too low" request-id req_1'
    And the proxy was revoked then closed

  Scenario: the refused answers are named even when closing the proxy fails, and that failure still ends the session
    Given a code tool session with the session token "tok" and the arguments "-p hello"
    And the proxy of the session saw 1 refused answers, the last read '529 overloaded_error no error message no request-id'
    And closing the proxy of the session fails
    When I run the code tool with "piped text" on stdin
    Then the code tool fails with "auth proxy close failed"
    And the code tool stderr is "sandbox stderr" followed by the line 'architect-os auth proxy: 1 answer of this session refused; the last: 529 overloaded_error no error message no request-id'

  # expected because: « l'adaptateur par lequel passent tous les flux le remplace par une marque avant d'écrire le moindre octet, sur les deux canaux, y compris quand il est coupé entre deux morceaux ; un scénario fait imprimer son jeton à une session et ne le retrouve dans aucun fichier » (orchestration-fable-5-2.md §14)
  Scenario: a session that prints its token on both channels, cut between two chunks, gives the host the mark and never the token
    Given a code tool session with the session token "0123456789abcdef" and the arguments "-p x"
    And the sandbox prints "out 01234567" then "89abcdef end" on stdout and "err 0123" then "456789abcdef!" on stderr
    When I run the code tool
    Then the code tool exits with 0
    And the code tool stdout is "out [redacted] end"
    And the code tool stderr is "err [redacted]!"

  # expected because: « Chaque flux écrit par l'hôte a un plafond d'octets lu dans le fichier descriptif » (tools/runtime/admission.json, carried by the receipt) « ; au-delà, l'exécution est arrêtée et rend un refus nommé : un flux coupé ne donne jamais un verdict vert »
  Scenario Outline: a session that writes beyond its admitted output bound on <channel> is stopped and refused by name
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the sandbox writes one byte more than the admitted output bound on <channel>, then waits to be stopped
    When I run the code tool
    Then the code tool fails with the sandbox error "OUTPUT_TOO_LARGE" "OUTPUT_TOO_LARGE: sortie de la session au-delà de 4096 octets"
    And the sandbox was stopped
    And the host was given exactly the admitted output bound on <channel>
    And both streams of the host are still open, and take a line after the session
    And the proxy was revoked then closed

    Examples:
      | channel |
      | stdout  |
      | stderr  |

  # expected because: a descendant that left the group can hold the outputs open after the process ends; the host waits DRAIN_MS, then closes them and returns the exit code; what the guard kept back, a beginning of the token, is not given
  Scenario: outputs held open after the end of the process are closed after the drain delay, and the exit code is returned
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the sandbox prints "kept to" and exits with 0 while its outputs stay open, the drain scheduled by hand
    When I run the code tool and fire the drain
    Then the code tool exits with 0
    And the drain was scheduled once for 5000 milliseconds
    And the code tool stdout is "kept "
    And both streams of the host are still open, and take a line after the session

  # expected because: the channels are emptied to their end, what the guard kept back included, before the exit is returned; the drain that was not needed is cancelled
  Scenario: outputs that end with the process are given whole before the exit code is returned, and the drain is cancelled
    Given a code tool session with the session token "tok-0123" and the arguments "-p x"
    And the sandbox prints "kept tok-0" on stdout, ends its outputs and exits with 0, the drain scheduled by hand
    When I run the code tool
    Then the code tool exits with 0
    And at its return, the code tool had given "kept tok-0" on stdout
    And the drain was scheduled once for 5000 milliseconds
    And the drain was cancelled once

  # expected because: « un flux coupé ne donne jamais un verdict vert »: a host that reads slowly leaves bytes the guard has not judged yet when the output ends; the exit waits for the guard's end, and the overflow is refused by name
  Scenario: an output that passes its bound and ends while a slow host still reads is refused by name
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And a host stdout that takes one chunk per turn of the event loop, an output bound of 65536 bytes, and a sandbox that writes one byte more in chunks of 1024, ends its outputs and exits with 0
    When I run the code tool
    Then the code tool fails with the sandbox error "OUTPUT_TOO_LARGE" "OUTPUT_TOO_LARGE: sortie de la session au-delà de 65536 octets"

  # expected because: « une sortie en erreur ou détruite avant sa fin ne donne plus rien »: an output that breaks ends its channel, and the host returns the exit code
  Scenario: an output that breaks with an error ends its channel, and the exit code is returned
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the sandbox prints "x" on stdout, then its stdout breaks with an error, and it exits with 0
    When I run the code tool
    Then the code tool exits with 0

  Scenario: in a terminal, the session runs in the terminal and a signal exit gives 1
    Given a code tool session with the session token "tok" and the arguments "-c"
    And the session has a terminal, where the sandbox exits by a signal
    When I run the code tool
    Then the code tool exits with 1
    And the sandbox ran in the terminal with the command of code.json, the system prompt and "-c"
    And the proxy was revoked then closed

  Scenario: the session of code.json gets the build prompt of the launcher, exactly once
    Given a code tool session with the session token "tok" and the arguments "-p hi"
    And the session takes the system prompt of the dependencies of code.json
    When I run the code tool with "hi" on stdin
    Then the code tool exits with 0
    And the sandbox ran the profile "builder" in "/work" with the command of code.json, the system prompt and "-p hi"
    And the command of the sandbox carries exactly one --append-system-prompt-file

  Scenario: the build prompt comes from the launcher and nothing from the worktree, even when it holds a CLAUDE.md
    Given a hand-written git layout for the linked worktree "w"
    And the worktree "w" holds the file "CLAUDE.md"
    And a process with INIT_CWD in "src" of the worktree "w"
    When I build the process dependencies with stdout not a terminal
    Then the system prompt of the dependencies is the build prompt of the launcher

  Scenario: a piped sandbox that exits by a signal gives 1
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the piped sandbox exits by a signal
    When I run the code tool
    Then the code tool exits with 1
    And the code tool stdin is destroyed and no longer piped

  Scenario: a runner that fails still revokes and closes the proxy
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the runner fails with "no srt"
    When I run the code tool
    Then the code tool fails with "no srt"
    And the proxy was revoked then closed

  Scenario: an unreadable host credential stops before any proxy
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the host credential cannot be read
    When I run the code tool
    Then the code tool fails with the sandbox error "ISOLATION_UNAVAILABLE" "ISOLATION_UNAVAILABLE: identifiant de l'hôte illisible (keychain locked) : se connecter avec claude (`claude auth login`) sur l'hôte, hors d'une sandbox qui cache le trousseau ou ~/.claude"
    And no proxy was started

  Scenario: the process dependencies come from code.json, the environment and the arguments
    Given a process with INIT_CWD "/target", the cwd "/elsewhere" and the arguments "node code.ts -p x"
    When I build the process dependencies with standard streams that are terminals
    Then the dependencies run in "/target" with the arguments "-p x" in a terminal
    And the dependencies load the tool of code.json
    And the dependencies give the auth proxy the admitted runtime root "/test/runtime"
    And the dependencies start the auth proxy of auth-proxy.ts
    And the dependencies give a fresh 64-hex session token each time
    And the dependencies build an srt runner for the variables "authProxyPort" "1" and "sessionToken" "t"
    And the dependencies pass the process streams through
    And the output bound of the dependencies, outside an admitted run, is refused with "RUNTIME_ENTRY_REQUIRED"

  Scenario: without INIT_CWD the process runs in its cwd; one stream that is not a terminal means no terminal
    Given a process without INIT_CWD, the cwd "/elsewhere" and the arguments "node code.ts"
    When I build the process dependencies with stdout not a terminal
    Then the dependencies run in "/elsewhere" with the arguments "" without a terminal

  Scenario: the srt runner options of the code tool
    Given a process with INIT_CWD "/target", the cwd "/elsewhere" and the arguments "node code.ts"
    Then the srt options for the variables "authProxyPort" "1" and "sessionToken" "t" are those of the package

  Scenario Outline: a failure is reported on stderr with exit code 2: <case>
    When the code tool failure reporter gets <error>
    Then it returns 2 and writes "<line>" to stderr

    Examples:
      | case             | error                                      | line                         |
      | a sandbox error  | a sandbox error "PROFILE_INVALID" "no way" | architect-os code: PROFILE_INVALID: no way\n |
      | any other error  | the error "boom"                           | architect-os code: Error: boom\n |

  Scenario: with review.json, the session gets the launcher prompt and no worktree prompt
    Given a code tool session with the session token "tok" and the arguments "-p brief"
    And the session takes the tool and the system prompt of the dependencies of review.json
    When I run the code tool with "brief" on stdin
    Then the code tool exits with 0
    And the sandbox ran the profile "reviewer" with the command of review.json, the launcher prompt and "-p brief"

  Scenario: the dependencies of review.json leave the worktree prompt aside even when the worktree has one
    Given a hand-written git layout for the linked worktree "w"
    And the worktree "w" holds the file "CLAUDE.md"
    And a process with INIT_CWD in "src" of the worktree "w"
    When I build the process dependencies of the tool file "review.json"
    Then the dependencies load the tool of review.json
    And the system prompt of the dependencies is the review prompt of the launcher

  Scenario: the review dependencies load review.json, profile reviewer and the committed launcher prompt
    Given a process with INIT_CWD "/target", the cwd "/elsewhere" and the arguments "node review.ts"
    When I build the review dependencies
    Then the dependencies load the tool of review.json
    And the profile of the dependencies is "reviewer"
    And the system prompt of the dependencies is the review prompt of the launcher

  Scenario: the session passes the system prompt after the command and before the arguments
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session system prompt is "/a/first.md"
    When I run the code tool with "x" on stdin
    Then the sandbox ran the command of code.json, the system prompt "/a/first.md", and "-p x"

  Scenario: a named launcher prompt file that is missing is refused, naming the file
    Given a hand-written git layout for the linked worktree "w"
    And a process with INIT_CWD in "src" of the worktree "w"
    And a tool file derived from code.json naming the launcher prompt file "prompts/absent.md"
    When I build the process dependencies of the stored tool file
    Then the system prompt of the dependencies is refused naming the launcher file "prompts/absent.md"

  Scenario: a session whose system prompt is refused stops before any proxy starts
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session system prompt is refused with "no bar"
    When I run the code tool
    Then the code tool fails with the sandbox error "ISOLATION_UNAVAILABLE" "ISOLATION_UNAVAILABLE: no bar"
    And no proxy was started

  Scenario: the sandbox is stopped when the scheduled limit fires, and the limit is cancelled once it has ended
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session has the limit of 5000 milliseconds, scheduled by hand
    When I run the code tool and fire its limit
    Then the code tool exits with 1
    And the limit was scheduled once for 5000 milliseconds
    And the limit was cancelled 1 times
    And the proxy was revoked then closed

  Scenario: the limit is cancelled when the sandbox ends first
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session has the limit of 5000 milliseconds, scheduled by hand
    When I run the code tool with "done" on stdin
    Then the code tool exits with 0
    And the limit was scheduled once for 5000 milliseconds
    And the limit was cancelled 1 times
    And the code tool stdout is "done"

  Scenario: without a limit nothing is scheduled
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session has no limit but a schedule by hand
    When I run the code tool with "done" on stdin
    Then the code tool exits with 0
    And no limit was scheduled

  Scenario: the terminal run takes no limit
    Given a code tool session with the session token "tok" and the arguments "-c"
    And the session has the limit of 5000 milliseconds, scheduled by hand
    And the session has a terminal, where the sandbox exits by a signal
    When I run the code tool
    Then the code tool exits with 1
    And no limit was scheduled

  Scenario: the real timer fires after its delay and the function it returns cancels it
    Then the real timer fires after its delay, and not once cancelled

  Scenario: a limit longer than the platform can wait for is waited for, and does not fire at once
    Node arms a delay above 2147483647 ms after 1 ms: an operator limit of a month would end the session at its start.
    Then the real timer waits 90 days in waits the platform accepts, fires once at the end, and is cancelled during its last wait

  Scenario: in api-key scheme, the session passes x-api-key to the proxy
    Given a code tool session with the session token "tok" and the arguments "-p hi"
    And the session uses the "x-api-key" scheme
    When I run the code tool with "hi" on stdin
    Then the code tool exits with 0
    And the proxy was started with the scheme "x-api-key"

  Scenario: in api-key scheme, a missing operator file stops before any proxy with an API-key hint
    Given a code tool session with the session token "tok" and the arguments "-p x"
    And the session uses the "x-api-key" scheme
    And the host credential fails with "API_KEY_COMMAND_MISSING: /home/api-key-command.json"
    When I run the code tool
    Then the code tool fails with the sandbox error "ISOLATION_UNAVAILABLE" "ISOLATION_UNAVAILABLE: identifiant de l'hôte illisible (API_KEY_COMMAND_MISSING: /home/api-key-command.json) : écrire la commande de la clé d'API dans ~/.config/architect-os/api-key-command.json (0600) sur l'hôte"
    And no proxy was started

  Scenario: processDependencies selects x-api-key from ARCHITECT_OS_CLAUDE_AUTH=api-key and reads the key of the operator's command, never ANTHROPIC_API_KEY
    Given a process with env '{"INIT_CWD":"/target","ARCHITECT_OS_CLAUDE_AUTH":"api-key","ANTHROPIC_API_KEY":"fake-key-of-the-env"}', the cwd "/elsewhere" and the arguments "node code.ts -p x"
    And an operator file of the API key command running '["/usr/bin/printf","fake-key-of-the-file"]', its program pinned
    When I build the process dependencies over that operator file
    Then the dependencies carry the scheme "x-api-key"
    And the dependencies credential reads "fake-key-of-the-file"

  Scenario: processDependencies defaults to bearer scheme when ARCHITECT_OS_CLAUDE_AUTH is unset
    Given a process with INIT_CWD "/target", the cwd "/elsewhere" and the arguments "node code.ts -p x"
    When I build the process dependencies with stdout not a terminal
    Then the dependencies carry the scheme "bearer"

  Scenario: processDependencies refuses an unknown ARCHITECT_OS_CLAUDE_AUTH mode
    Given a process with env '{"INIT_CWD":"/target","ARCHITECT_OS_CLAUDE_AUTH":"magic"}', the cwd "/elsewhere" and the arguments "node code.ts -p x"
    Then building the process dependencies is refused with "unknown ARCHITECT_OS_CLAUDE_AUTH: magic (expected oauth or api-key)"
