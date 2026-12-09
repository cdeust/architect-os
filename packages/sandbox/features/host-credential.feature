Feature: the credential of the host: OAuth of the keychain, or the API key a command of the operator's file prints
  In api-key mode the host auth proxy reads the Anthropic API key through a command that the operator writes in one
  file on the host, ~/.config/architect-os/api-key-command.json under the home of the account (never HOME), which
  every srt profile denies to the sessions. The command is not in the repository. The proxy runs it at run time, as
  it runs the command of the keychain: without a shell, bounded in time and output, the key kept in memory, never
  logged, written nor given to the sandbox, and read again when the upstream refuses it. The environment is no
  source of the key (journal, §197). The program is a binary named by its real path: no link anywhere on it, no script.
  Every key below is fake, printed by /usr/bin/printf, a copy of it, or the system shell given a counting body.

  Rule: the operator file is one argv, the program an absolute path, and nothing else

    Scenario: the committed example of the operator file matches its schema, its item a placeholder
      When the committed example of the operator file of the API key command is parsed by its schema
      Then the example is accepted, with the argv '["/usr/bin/security","find-generic-password","-s","<item-name>","-w"]'

    Scenario Outline: a broken copy of the operator file is refused by its schema: <case>
      Given an operator file of the API key command holding '<json>'
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+/api-key-command\.json: does not match its schema"

      Examples:
        | case                           | json                                          |
        | no argv                        | {}                                            |
        | an empty argv                  | {"argv":[]}                                   |
        | an argv that is a string       | {"argv":"/bin/echo fake-key"}                 |
        | a relative program             | {"argv":["echo","fake-key"]}                  |
        | a program that is not a string | {"argv":[1]}                                  |
        | a program with ..              | {"argv":["/bin/../bin/echo","fake-key"]}      |
        | an empty argument              | {"argv":["/bin/echo",""]}                     |
        | an argument with a NUL byte    | {"argv":["/bin/echo","fake\u0000key"]}        |
        | an argument that is a number   | {"argv":["/bin/echo",1]}                      |
        | a key beside argv              | {"argv":["/bin/echo","fake-key"],"shell":true} |

    Scenario: a private operator file whose program is a binary only its owner writes is read as its argv
      Given an operator file of the API key command holding '{"argv":["/usr/bin/printf","fake-key"]}'
      When I read the operator file of the API key command
      Then the operator file of the API key command gives the argv '["/usr/bin/printf","fake-key"]'

    Scenario Outline: the operator file is refused, by name and path, never by its content: <case>
      Given an operator file of the API key command holding '{"argv":["/usr/bin/printf","fake-key"]}'
      And the operator file of the API key command is changed: <case>
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "<reason>"
      And the refusal does not contain "fake-key"

      Examples:
        | case                                                                                                 | reason                                                                                                                                     |
        | it is absent                                                                                         | ^API_KEY_COMMAND_MISSING: /.+/architect-os/api-key-command\.json$                                                                          |
        | its folder is absent                                                                                 | ^API_KEY_COMMAND_MISSING: /.+/architect-os/api-key-command\.json$                                                                          |
        | its folder is a symbolic link                                                                        | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                                                |
        | its folder is reached through a link                                                                 | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                                                |
        | its folder is open to the group                                                                      | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                                                |
        | it is a symbolic link to a private file                                                              | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                                    |
        | it is readable by the group                                                                          | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                                    |
        | it is writable by the others                                                                         | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                                    |
        | it has a second hard link                                                                            | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                                    |
        | it is not JSON                                                                                       | ^API_KEY_COMMAND_REFUSED: /.+: not JSON$                                                                                                   |
        | its program is absent                                                                                | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a file that only its owner can write$                                                    |
        | its program is a folder                                                                              | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a file that only its owner can write$                                                    |
        | its program is writable by the group                                                                 | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a file that only its owner can write$                                                    |
        | its program is writable by the others                                                                | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a file that only its owner can write$                                                    |
        | its program cannot be read                                                                           | ^API_KEY_COMMAND_REFUSED: /.+: its program cannot be read$                                                                                 |
        | its program is a script of this account                                                              | ^API_KEY_COMMAND_SCRIPT_REFUSED: /.+: its program is a script \(#!\): name a binary$                                                       |
        | its program is in a folder writable by the group                                                     | ^API_KEY_COMMAND_REFUSED: /.+: a folder above its program is not owned by root or this account, or is writable by the group or the others$ |
        | its program is in a folder writable by the others                                                    | ^API_KEY_COMMAND_REFUSED: /.+: a folder above its program is not owned by root or this account, or is writable by the group or the others$ |
        | its program is in a sticky folder open to all                                                        | ^API_KEY_COMMAND_REFUSED: /.+: a folder above its program is not owned by root or this account, or is writable by the group or the others$ |
        | its program is two folders below a folder writable by the others                                     | ^API_KEY_COMMAND_REFUSED: /.+: a folder above its program is not owned by root or this account, or is writable by the group or the others$ |
        | its program is a link to /usr/bin/printf                                                             | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$                   |
        | a folder above its program is a link to /usr/bin                                                     | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$                   |
        | its program is a link of a closed folder to a link of an open folder to /usr/bin/printf              | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$                   |
        | its program is under a folder link of a closed folder to a folder link of an open folder to /usr/bin | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$                   |
        | its program is a relative link of a closed folder to a link of an open folder to /usr/bin/printf     | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$                   |

    Scenario Outline: the owner of the program and of each folder above it is root or the account that reads: <case>
      Given the API key command runs the program <program>
      When the program of the API key command is checked for <account>
      Then the check of the program of the API key command gives "<verdict>"

      Examples:
        | case                                                          | program                                            | account         | verdict                                                                                                         |
        | a copy of a binary, of this account, in its folders           | a copy of /usr/bin/printf in the scenario's folder | this account    | accepted                                                                                                        |
        | a copy of a binary, of this account, read for another account | a copy of /usr/bin/printf in the scenario's folder | another account | API_KEY_COMMAND_REFUSED: its program is not owned by root or this account                                       |
        | a program of root, in folders of root                         | /usr/bin/printf                                    | another account | accepted                                                                                                        |
        | a link to a program of root, read for root                    | a link of the scenario's folder to /usr/bin/printf | root            | API_KEY_COMMAND_REFUSED: its program is not named by its real path (a symbolic link on it, or another spelling) |

    Scenario: checking a program, which reads its first two bytes, leaves no descriptor of it open
      Given the API key command runs the program a copy of /usr/bin/printf in the scenario's folder
      When ten checks of the program of the API key command are made for this account
      Then the check of the program of the API key command gives "accepted"
      And the process holds as many open descriptors as before the checks

    Scenario: an operator file read for another account is refused: its folder is not that account's
      Given an operator file of the API key command holding '{"argv":["/usr/bin/printf","fake-key"]}'
      When I read the operator file of the API key command as another account
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$"

    Scenario: the operator file of the host is under the home of the account, never under HOME
      Then the API key command file is .config/architect-os/api-key-command.json under the real home of the account

    Scenario: srt is given the same home, the account's, never HOME: the folder of the operator file is the one every profile denies
      Given HOME is set to the scenario's folder
      When the options of the code tool and of a platform process are made
      Then the home of both is the real home of the account
      And each of the five profiles denies the reading of the folder of the operator file and of the admission receipts

  Rule: the key is the one line the command prints; nothing the command prints reaches an error

    Scenario: the key is the output of the command, trimmed
      Given an API key command source whose operator file runs '["/usr/bin/printf","  fake-key-of-the-scenario  \\n"]'
      Then reading the credential gives '{"accessToken":"fake-key-of-the-scenario"}'

    Scenario Outline: an output that is not one key on one line is refused without being echoed: <case>
      Given an API key command source whose operator file runs '<argv>'
      Then reading the credential is refused with "^API key command output is not one key on one line$"

      Examples:
        | case           | argv                              |
        | no output      | ["/usr/bin/true"]                 |
        | blank output   | ["/usr/bin/printf","   \\n"]      |
        | a space inside | ["/usr/bin/printf","fake key\\n"] |

    Scenario Outline: an output with a control or non-ASCII character, or a line ending before its end, is refused by name, before any trimming, without being echoed: <case>
      Given an API key command source whose operator file runs '["/usr/bin/printf","<format>"]'
      Then reading the credential is refused with "^API_KEY_COMMAND_OUTPUT_REFUSED: a control or non-ASCII character, or a line ending before the end$"

      Examples:
        | case                         | format                       |
        | a NUL byte inside            | fake\\\\000key\\\\n |
        | 0x01 inside                  | fake\\\\001key\\\\n |
        | 0x1f inside                  | fake\\\\037key\\\\n |
        | a tab before                 | \\\\tfake-key\\\\n |
        | a carriage return at the end | fake-key\\\\r\\\\n |
        | DEL (0x7f) inside            | fake\\\\177key\\\\n |
        | a byte 0x80, not UTF-8       | fake\\\\200key\\\\n |
        | a non-ASCII letter           | fak\\\\303\\\\251-key\\\\n |
        | a no-break space before      | \\\\302\\\\240fake-key\\\\n |
        | a byte order mark before     | \\\\357\\\\273\\\\277fake-key\\\\n |
        | two lines                    | fake-a\\\\nfake-b\\\\n |
        | two line endings at the end  | fake-key\\\\n\\\\n |
        | a line ending before the key | \\\\nfake-key |

    Scenario: an output of printable ASCII up to its bounds, 0x21 and 0x7e, is the key
      Given an API key command source whose operator file runs '["/usr/bin/printf","!fake~key~\\n"]'
      Then reading the credential gives '{"accessToken":"!fake~key~"}'

    Scenario: a command that fails is named by its exit, never by what it printed
      Given an API key command source whose operator file runs '["/usr/bin/printf","fake-key-printed %d\\n","fake-not-a-number"]'
      Then reading the credential is refused with "^credential command exited with code 1$"

    Scenario: a missing operator file refuses the reading, by name
      Given an API key command source over an operator file that is absent
      Then reading the credential is refused with "^API_KEY_COMMAND_MISSING: /.+/api-key-command\.json$"

    Scenario: the operator file is read again at each reading of the command: a file broken after the first key refuses the next one
      Given an API key command source whose operator file runs a command that prints "fake-k1" at its first run and "fake-k2" afterwards
      When I read the credential, then again saying each of '[]' was just refused
      And the operator file of the API key command is changed: it is not JSON
      Then reading the credential again, saying "fake-k1" was just refused, is refused with "^API_KEY_COMMAND_REFUSED: /.+: not JSON$"

  Rule: a credential source keeps what it read, and reads again only the credential the upstream has just refused

    Scenario Outline: contract of a credential source, <adapter>
      Given a credential source "<adapter>" that gives "fake-k1" at its first reading and "fake-k2" afterwards
      When I read the credential, then again saying each of '[null,"fake-k1","zz","fake-k1"]' was just refused
      Then the readings give the access tokens '["fake-k1","fake-k1","fake-k2","fake-k2","fake-k2"]'
      And the credential command ran 2 times

      Examples:
        | adapter                              |
        | in-memory                            |
        | OAuth command of the keychain        |
        | API key command of the operator file |

  Rule: ARCHITECT_OS_CLAUDE_AUTH selects the source, in one function every tool calls, without fallback

    Scenario Outline: hostCredential selects oauth (bearer) by default or when requested: <case>
      Given a credential command that prints the JSON '{"claudeAiOauth":{"accessToken":"oauth-fixture"}}'
      When I select the host credential with env '<env>'
      Then the selected host credential scheme is "bearer"
      And reading the credential gives '{"accessToken":"oauth-fixture"}'

      Examples:
        | case     | env                                  |
        | unset    | {}                                   |
        | explicit | {"ARCHITECT_OS_CLAUDE_AUTH":"oauth"} |

    Scenario: hostCredential in api-key mode reads the key of the operator's command, and ANTHROPIC_API_KEY is no source
      Given a credential command that counts its runs and prints the access token "oauth-fixture" valid for one hour
      And an operator file of the API key command holding '{"argv":["/usr/bin/printf","fake-key-of-the-file"]}'
      When I select the host credential with env '{"ARCHITECT_OS_CLAUDE_AUTH":"api-key","ANTHROPIC_API_KEY":"fake-key-of-the-env"}' and that operator file
      Then the selected host credential scheme is "x-api-key"
      And reading the credential gives '{"accessToken":"fake-key-of-the-file"}'
      And the OAuth command of the keychain never ran

    Scenario: hostCredential in api-key mode without an operator file is refused by name, and never falls back to OAuth
      Given a credential command that counts its runs and prints the access token "oauth-fixture" valid for one hour
      And an operator file of the API key command holding '{"argv":["/usr/bin/printf","fake-key-of-the-file"]}'
      And the operator file of the API key command is changed: it is absent
      When I select the host credential with env '{"ARCHITECT_OS_CLAUDE_AUTH":"api-key","ANTHROPIC_API_KEY":"fake-key-of-the-env"}' and that operator file
      Then the selected host credential scheme is "x-api-key"
      And reading the credential is refused with "^API_KEY_COMMAND_MISSING: /.+/api-key-command\.json$"
      And the OAuth command of the keychain never ran

    Scenario Outline: hostCredential refuses an unknown ARCHITECT_OS_CLAUDE_AUTH value: <case>
      Given a credential command with no argv
      Then selecting the host credential with env '<env>' is refused with "<reason>"

      Examples:
        | case    | env                                  | reason                                                                  |
        | unknown | {"ARCHITECT_OS_CLAUDE_AUTH":"magic"} | ^unknown ARCHITECT_OS_CLAUDE_AUTH: magic \(expected oauth or api-key\)$ |
        | empty   | {"ARCHITECT_OS_CLAUDE_AUTH":""}      | ^unknown ARCHITECT_OS_CLAUDE_AUTH:  \(expected oauth or api-key\)$      |

  Rule: the key goes upstream in x-api-key, and nowhere else: not the usage log, not a stream, not the sandbox

    Scenario: a session in api-key mode, through the real auth proxy: the key refused once is read again, and no key leaves the host proxy but upstream
      Given a fake Anthropic upstream that refuses its first request (401) and answers the next with a usage
      And a host process in api-key mode whose operator file runs a command that prints "fake-leak-k1" at its first run and "fake-leak-k2" afterwards
      When the code tool runs one session of code.json over the real auth proxy, which posts one request through it
      Then the session exits with 0, and the proxy answered its request with 200
      And the upstream received the keys '["fake-leak-k1","fake-leak-k2"]' in x-api-key, and no authorization
      And the usage log holds the statuses '[401,200]' and neither "fake-leak-k1" nor "fake-leak-k2"
      And neither "fake-leak-k1" nor "fake-leak-k2" is in the variables given to the sandbox, nor in the closed environment of the builder profile, whose ANTHROPIC_API_KEY is the session token
      And neither "fake-leak-k1" nor "fake-leak-k2" is on the stdout or the stderr of the code tool

    Scenario: a key command whose output is refused stops the session before any proxy, and what it printed reaches no stream
      Given a host process in api-key mode whose operator file runs '["/usr/bin/printf","%s\\n%s\\n","fake-leak-a","fake-leak-b"]'
      When the code tool runs one session of code.json over the real auth proxy, and its failure is reported
      Then the code tool stderr is the line "architect-os code: ISOLATION_UNAVAILABLE: identifiant de l'hôte illisible (API_KEY_COMMAND_OUTPUT_REFUSED: a control or non-ASCII character, or a line ending before the end) : écrire la commande de la clé d'API dans ~/.config/architect-os/api-key-command.json (0600) sur l'hôte"
      And no auth proxy was started for the session
      And neither "fake-leak-a" nor "fake-leak-b" is on the stdout or the stderr of the code tool
