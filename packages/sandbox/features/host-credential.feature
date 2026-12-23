Feature: the credential of the host: OAuth of the keychain, or the API key a command of the operator's file prints
  In api-key mode the host auth proxy reads the Anthropic API key through a command that the operator writes in one
  file on the host, ~/.config/architect-os/api-key-command.json under the home of the account (never HOME), which
  every srt profile denies to the sessions. The command is not in the repository. The proxy runs it at run time, as
  it runs the command of the keychain: without a shell, bounded in time and output, the key kept in memory, never
  logged, written nor given to the sandbox, and read again when the upstream refuses it. Both commands run in one
  closed environment, at the root: of what the launcher holds, the child receives the names of one closed list and
  nothing else. The environment is no source of the key (journal, §197). The program is named by its real path, no link anywhere on it, and bound to its
  content: the file carries the SHA-256 of the program, and only those exact bytes, a native executable, are accepted.
  Who may write the program or a folder above it is no rule: no owner and no mode of the program is read.
  Every key below is fake, printed by /usr/bin/printf, a copy of it, or the system shell given a counting body, each
  pinned by the scenario to the digest of its bytes at that moment.

  Rule: the operator file is one argv, the program an absolute path, and the SHA-256 of that program; nothing else

    Scenario: the committed example of the operator file holds a placeholder where the pin goes: refused as committed, accepted once a digest takes its place
      When the committed example of the operator file of the API key command is parsed by its schema, as committed and with a digest in its sha256
      Then the example as committed is refused by its schema, on its sha256 alone
      And the example with a digest is accepted, with the argv '["/usr/bin/security","find-generic-password","-s","<item-name>","-w"]'

    Scenario Outline: a broken copy of the operator file is refused by its schema: <case>
      Given an operator file of the API key command holding '<json>'
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+/api-key-command\.json: does not match its schema \{.argv.:\[./absolute/program., \.\.\.\],.sha256.:.<64 lowercase hexadecimal digits>.\}$"

      Examples:
        | case                           | json                                                                                                                       |
        | no argv                        | {"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                                              |
        | an empty argv                  | {"argv":[],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                                    |
        | an argv that is a string       | {"argv":"/bin/echo fake-key","sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                  |
        | a program that is not a string | {"argv":[1],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                                   |
        | an empty argument              | {"argv":["/bin/echo",""],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                      |
        | an argument with a NUL byte    | {"argv":["/bin/echo","fake\u0000key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}         |
        | an argument that is a number   | {"argv":["/bin/echo",1],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}                       |
        | a key beside argv and sha256   | {"argv":["/bin/echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","shell":true} |
        | no sha256                      | {"argv":["/bin/echo","fake-key"]}                                                                                          |
        | a sha256 that is a number      | {"argv":["/bin/echo","fake-key"],"sha256":1}                                                                               |
        | an empty sha256                | {"argv":["/bin/echo","fake-key"],"sha256":""}                                                                              |
        | a sha256 in capitals           | {"argv":["/bin/echo","fake-key"],"sha256":"E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855"}              |
        | a sha256 of 63 digits          | {"argv":["/bin/echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b85"}               |
        | a sha256 with a digit before   | {"argv":["/bin/echo","fake-key"],"sha256":"0e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}             |
        | a sha256 with a digit after    | {"argv":["/bin/echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b8550"}             |
        | a sha256 with a letter after f | {"argv":["/bin/echo","fake-key"],"sha256":"g3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}              |
        | a sha256 with its prefix       | {"argv":["/bin/echo","fake-key"],"sha256":"sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}       |

    Scenario Outline: a program that is not written as its one canonical absolute path is refused by that reason, which does not quote it: <case>
      Given an operator file of the API key command holding '<json>'
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+/api-key-command\.json: its program is not an absolute path in its canonical form \(no .\.\.., no .\.., no doubled nor trailing slash\)$"

      Examples:
        | case                            | json                                                                 |
        | a relative program              | {"argv":["echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}             |
        | a relative program with a slash | {"argv":["bin/echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}         |
        | a program with ..               | {"argv":["/bin/../bin/echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"} |
        | a program with .                | {"argv":["/bin/./echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}      |
        | a doubled slash                 | {"argv":["/bin//echo","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}       |
        | a trailing slash                | {"argv":["/bin/echo/","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}       |
        | a trailing slash and a dot      | {"argv":["/bin/echo/.","fake-key"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}      |
        | a relative program, no sha256   | {"argv":["echo","fake-key"]}                                                                                         |

    Scenario: the root, canonical, passes the schema and is refused as what it is, not a regular file
      Given an operator file of the API key command holding '{"argv":["/"],"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}'
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+/api-key-command\.json: its program is not a regular file$"

    Scenario: a private operator file whose program holds the bytes its sha256 pins is read as its argv
      Given an operator file of the API key command running '["/usr/bin/printf","fake-key"]', its program pinned
      When I read the operator file of the API key command
      Then the operator file of the API key command gives the argv '["/usr/bin/printf","fake-key"]'

    Scenario Outline: the operator file is refused, by name and path, never by its arguments: <case>
      Given an operator file of the API key command running '["/usr/bin/printf","fake-key"]', its program pinned
      And the operator file of the API key command is changed: <case>
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "<reason>"
      And the refusal does not contain "fake-key"

      Examples:
        | case                                                                                                 | reason                                                                                                                   |
        | it is absent                                                                                         | ^API_KEY_COMMAND_MISSING: /.+/architect-os/api-key-command\.json$                                                        |
        | its folder is absent                                                                                 | ^API_KEY_COMMAND_MISSING: /.+/architect-os/api-key-command\.json$                                                        |
        | its folder is a symbolic link                                                                        | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                              |
        | its folder is reached through a link                                                                 | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                              |
        | its folder is open to the group                                                                      | ^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$                              |
        | it is a symbolic link to a private file                                                              | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                  |
        | it is readable by the group                                                                          | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                  |
        | it is writable by the others                                                                         | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                  |
        | it has a second hard link                                                                            | ^API_KEY_COMMAND_REFUSED: /.+: not a private file of this account \(0600, one link, no symbolic link\)$                  |
        | it is not JSON                                                                                       | ^API_KEY_COMMAND_REFUSED: /.+: not JSON$                                                                                 |
        | its program is absent                                                                                | ^API_KEY_COMMAND_REFUSED: /.+: its program cannot be read$                                                               |
        | its program cannot be read                                                                           | ^API_KEY_COMMAND_REFUSED: /.+: its program cannot be read$                                                               |
        | its program is a folder                                                                              | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a regular file$                                                        |
        | its program is a named pipe                                                                          | ^API_KEY_COMMAND_REFUSED: /.+: its program is not a regular file$                                                        |
        | its program is a script of this account, pinned                                                      | ^API_KEY_COMMAND_NOT_NATIVE: /.+: its program is not a native executable \(Mach-O or ELF\): name a binary$               |
        | its program is a link to /usr/bin/printf                                                             | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$ |
        | a folder above its program is a link to /usr/bin                                                     | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$ |
        | its program is a link of a closed folder to a link of an open folder to /usr/bin/printf              | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$ |
        | its program is under a folder link of a closed folder to a folder link of an open folder to /usr/bin | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$ |
        | its program is a relative link of a closed folder to a link of an open folder to /usr/bin/printf     | ^API_KEY_COMMAND_REFUSED: /.+: its program is not named by its real path \(a symbolic link on it, or another spelling\)$ |

  Rule: only the bytes the operator pinned are accepted, whoever may write them

    Scenario Outline: a pinned program whose bytes are not the pinned ones is refused by name, and the refusal gives no digest: <case>
      Given an operator file of the API key command running '["/usr/bin/printf","fake-key"]', its program pinned
      And the operator file of the API key command is changed: <case>
      When I read the operator file of the API key command
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_PIN_MISMATCH: /.+/api-key-command\.json: its program ./.+/key-command. does not hold the bytes its sha256 pins: find out why it changed, then pin it again \(shasum -a 256, or sha256sum\)$"
      And the refusal does not contain "fake-key"
      And the refusal holds no SHA-256 digest

      Examples:
        | case                                                                                                   |
        | its program is a pinned copy, one byte of which is then changed                                        |
        | its program is a pinned copy, then written through a write grant (an ACL on macOS, its mode elsewhere) |
        | its program is a pinned copy, then replaced by another binary through its folder                       |
        | its program is a copy pinned to the digest of another binary                                           |

    Scenario: a pinned program that anyone may write, in a folder anyone may write, is read: the pin is the rule, no mode is
      Given an operator file of the API key command running '["/usr/bin/printf","fake-key"]', its program pinned
      And the operator file of the API key command is changed: its program is a pinned copy open to all, in a folder open to all
      When I read the operator file of the API key command
      Then the operator file of the API key command gives the argv of that copy and "fake-key"

    Scenario Outline: a program is a native executable, by a closed list of first bytes, of any size: <program>
      Each file is checked against the true digest of its bytes: only what it is refuses it.

      Given the API key command runs the program <program>
      When the program of the API key command is checked against the digest of its bytes
      Then the check of the program of the API key command gives "<verdict>"

      Examples:
        | program                                                      | verdict                                                                                           |
        | a copy of /usr/bin/printf in the scenario's folder           | accepted                                                                                          |
        | the shell of this host, by its real path                     | accepted                                                                                          |
        | a file of the bytes feedface000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes feedfacf000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes cefaedfe000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes cffaedfe000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes cafebabe000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes bebafeca000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes 7f454c46000000000000000000000000         | accepted                                                                                          |
        | a file of the bytes 7f454c46                                 | accepted                                                                                          |
        | a file of 67108865 bytes that starts with the bytes 7f454c46 | accepted                                                                                          |
        | a file of the bytes 7f454c                                   | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the bytes 007f454c46000000                         | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the bytes cafebabf000000000000000000000000         | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the bytes 7f454c47000000000000000000000000         | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of no byte                                            | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the text "#!/bin/sh"                               | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the text " #!/bin/sh"                              | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of the text "printf fake-key"                         | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |
        | a file of 70000 bytes that starts with the bytes 00000000    | API_KEY_COMMAND_NOT_NATIVE: its program is not a native executable (Mach-O or ELF): name a binary |

    Scenario: checking a program, which reads it whole, leaves no descriptor of it open, accepted or refused
      Given the API key command runs the program a copy of /usr/bin/printf in the scenario's folder
      When ten checks of the program of the API key command are made against the digest of its bytes, then ten against another digest
      Then the check of the program of the API key command gives "accepted"
      And the process holds as many open descriptors as before the checks

    Scenario: an operator file read for another account is refused: its folder is not that account's
      Given an operator file of the API key command running '["/usr/bin/printf","fake-key"]', its program pinned
      When I read the operator file of the API key command as another account
      Then reading the operator file of the API key command is refused with "^API_KEY_COMMAND_REFUSED: /.+: its folder is not a private folder of this account \(0700\)$"

    Scenario: the operator file of the host is under the home of the account, never under HOME
      Then the API key command file is .config/architect-os/api-key-command.json under the real home of the account

    Scenario: srt is given the same home, the account's, never HOME: the folder of the operator file is the one every profile denies
      Given HOME is set to the scenario's folder
      When the options of the code tool and of a platform process are made
      Then the home of both is the real home of the account
      And each of the six profiles denies the reading of the folder of the operator file and of the admission receipts

    Scenario: the home that the evidence of a replay and a next brief write as <home> is the account's, never HOME
      The issuer of a next pass derives the same brief with its own places: step-admission-next.feature plays it.
      Given HOME is set to the scenario's folder
      Then the host paths of the specimen dependencies and the places of the step:next dependencies give the real home of the account

    Scenario: a program that grows while it is read is refused by name, and is not read without end
      Given the API key command runs the program a copy of /usr/bin/printf in the scenario's folder
      When the program of the API key command is checked against the digest of its bytes while it grows
      Then the check of the program of the API key command gives "API_KEY_COMMAND_REFUSED: its program grew while it was read"

    Scenario Outline: an error after the program is opened is the named refusal, never a raw error, and its descriptor is closed: <call>
      Given the API key command runs the program a copy of /usr/bin/printf in the scenario's folder
      When the program of the API key command is checked against the digest of its bytes while <call> fails
      Then the check of the program of the API key command gives "API_KEY_COMMAND_REFUSED: its program cannot be read"
      And the process holds as many open descriptors as before the checks

      Examples:
        | call            |
        | fstat           |
        | its first read  |
        | its second read |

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

  Rule: a credential command, of the keychain or of the key, runs in one closed environment and at the root

    Scenario Outline: of what the host holds, a credential command receives the names of the closed list, nothing else, and runs at the root: <host>
      The host holds a linker variable of each system, an option of Node, PATH, HOME and a name of the scenario.

      Given the closed list of the environment of a credential command is '["DBUS_SESSION_BUS_ADDRESS"]'
      When a credential command prints its environment and its directory, on a host that holds '<held>'
      Then the credential command received exactly the environment '<received>'
      And the credential command ran in the directory "/"

      Examples:
        | host                        | held                                                                                                                                                                                                                                     | received                                             |
        | it holds the listed name    | {"DBUS_SESSION_BUS_ADDRESS":"unix:path=/fake/bus","DYLD_INSERT_LIBRARIES":"/fake/absent.dylib","LD_PRELOAD":"/fake/absent.so","NODE_OPTIONS":"--require /fake/absent.cjs","PATH":"/fake/bin","HOME":"/fake/home","AOS_UNLISTED":"fake"} | {"DBUS_SESSION_BUS_ADDRESS":"unix:path=/fake/bus"} |
        | it holds no listed name     | {"DYLD_INSERT_LIBRARIES":"/fake/absent.dylib","LD_PRELOAD":"/fake/absent.so","NODE_OPTIONS":"--require /fake/absent.cjs","PATH":"/fake/bin","HOME":"/fake/home","AOS_UNLISTED":"fake"}                                                 | {}                                                   |

    Scenario: the OAuth command of the keychain still runs, a Node program that a linker variable or NODE_OPTIONS of the host would stop, and sees the listed name alone, at the root
      When the OAuth command of the keychain reports which names it sees and its directory, on a host that holds '{"DBUS_SESSION_BUS_ADDRESS":"unix:path=/fake/bus","DYLD_INSERT_LIBRARIES":"/fake/absent.dylib","LD_PRELOAD":"/fake/absent.so","NODE_OPTIONS":"--require /fake/absent.cjs","PATH":"/fake/bin","HOME":"/fake/home","AOS_UNLISTED":"fake"}'
      Then the reported access token is '{"seen":["DBUS_SESSION_BUS_ADDRESS"],"directory":"/"}'

    Scenario: the API key command of the operator file prints the value of the listed name, of no other name the host holds, and runs at the root
      When the API key command of the operator file prints each name in turn, then its directory, on a host that holds '{"DBUS_SESSION_BUS_ADDRESS":"fake-bus-address","DYLD_INSERT_LIBRARIES":"/fake/absent.dylib","LD_PRELOAD":"/fake/absent.so","NODE_OPTIONS":"--require /fake/absent.cjs","PATH":"/fake/bin","HOME":"/fake/home","AOS_UNLISTED":"fake"}'
      Then the keys read are '{"DBUS_SESSION_BUS_ADDRESS":"fake-bus-address","DYLD_INSERT_LIBRARIES":null,"LD_PRELOAD":null,"NODE_OPTIONS":null,"PATH":null,"HOME":null,"AOS_UNLISTED":null,"directory":"/"}'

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
        | login file of Claude Code            |
        | API key command of the operator file |

  # expected because: « On Linux, credentials are stored in ~/.claude/.credentials.json with file mode 0600 », and on macOS « when the Keychain rejects the write » (https://code.claude.com/docs/en/authentication#credential-management, read on 23 December 2026)
  Rule: the login is read where Claude Code keeps it: the keychain, else its private file

    Scenario Outline: the login of the host, <keychain>, <file>
      Given a keychain command that <keychain>
      And a login file that <file>
      When I select the host credential with env '{}' and that login file
      Then reading the credential gives '<credential>'

      Examples:
        | keychain              | file                                                    | credential                                            |
        | gives "fake-keychain" | gives "fake-file"                                       | {"accessToken":"fake-keychain"}                       |
        | gives "fake-keychain" | is absent                                               | {"accessToken":"fake-keychain"}                       |
        | does not exist        | gives "fake-file"                                       | {"accessToken":"fake-file"}                           |
        | exits with 44         | gives "fake-file"                                       | {"accessToken":"fake-file"}                           |
        | does not exist        | gives "fake-file" until 9000000000000 beside other keys | {"accessToken":"fake-file","expiresAt":9000000000000} |

    Scenario Outline: a login that cannot be used is refused by its place, never by what it holds: <keychain>, <file>
      Given a keychain command that <keychain>
      And a login file that <file>
      When I select the host credential with env '{}' and that login file
      Then reading the credential is refused with "<reason>"

      Examples:
        | keychain       | file                              | reason                                                                                                 |
        | does not exist | is absent                         | ^credential command not started: ENOENT; no /.+/\.credentials\.json$                                   |
        | exits with 44  | is absent                         | ^credential command exited with code 44; no /.+/\.credentials\.json$                                   |
        | does not exist | gives "fake-file", read by others | ^LOGIN_FILE_REFUSED: /.+/\.credentials\.json is not a private file of this account \(0600, one link\)$ |
        | does not exist | gives "fake-file" through a link  | ^LOGIN_FILE_REFUSED: /.+/\.credentials\.json is not a private file of this account \(0600, one link\)$ |
        | does not exist | gives "fake-file" under two names | ^LOGIN_FILE_REFUSED: /.+/\.credentials\.json is not a private file of this account \(0600, one link\)$ |
        | does not exist | is not JSON                       | ^credential is not JSON$                                                                               |
        | does not exist | holds no login                    | ^credential has no access token$                                                                       |
        | does not exist | gives "fake-file" until 1000      | ^host credential expired$                                                                              |
        | gives no login | gives "fake-file"                 | ^credential has no access token$                                                                       |

    Scenario: the login file is the one of the account's home, never of HOME, in a folder every profile denies to the sessions
      Given HOME is set to the scenario's folder
      Then the login file is .claude/.credentials.json under the real home of the account
      And each of the six profiles denies the reading of the folder of the login file

    Scenario Outline: the login of another folder of Claude Code is not read, nor replaced by the usual one: <folder>
      Given a keychain command that gives "fake-keychain"
      And a login file that is absent
      Then selecting the login with CLAUDE_CONFIG_DIR at "<folder>" and the mode "<mode>" gives "<result>"

      Examples:
        | folder             | mode    | result                                                                                                                                                      |
        | unset              | oauth   | bearer                                                                                                                                                      |
        | empty              | oauth   | bearer                                                                                                                                                      |
        | the usual          | oauth   | bearer                                                                                                                                                      |
        | the usual, a slash | oauth   | bearer                                                                                                                                                      |
        | /fixture/work      | oauth   | CLAUDE_CONFIG_DIR_UNSUPPORTED: /fixture/work: only the login of <home>/.claude is kept from the sessions; unset it, or set ARCHITECT_OS_CLAUDE_AUTH=api-key |
        | /fixture/work      | api-key | x-api-key                                                                                                                                                   |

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
      And an operator file of the API key command running '["/usr/bin/printf","fake-key-of-the-file"]', its program pinned
      When I select the host credential with env '{"ARCHITECT_OS_CLAUDE_AUTH":"api-key","ANTHROPIC_API_KEY":"fake-key-of-the-env"}' and that operator file
      Then the selected host credential scheme is "x-api-key"
      And reading the credential gives '{"accessToken":"fake-key-of-the-file"}'
      And the OAuth command of the keychain never ran

    Scenario: hostCredential in api-key mode without an operator file is refused by name, and never falls back to OAuth
      Given a credential command that counts its runs and prints the access token "oauth-fixture" valid for one hour
      And an operator file of the API key command running '["/usr/bin/printf","fake-key-of-the-file"]', its program pinned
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

    Scenario Outline: the billing a planning request names follows the same mode, so a request paid by API key says so: <case>
      Then the billing of the host with env '<env>' is "<billing>"

      Examples:
        | case     | env                                                                   | billing      |
        | unset    | {}                                                                    | subscription |
        | oauth    | {"ARCHITECT_OS_CLAUDE_AUTH":"oauth"}                                  | subscription |
        | api-key  | {"ARCHITECT_OS_CLAUDE_AUTH":"api-key"}                                | api-key      |
        | key env  | {"ARCHITECT_OS_CLAUDE_AUTH":"oauth","ANTHROPIC_API_KEY":"fake-key"}   | subscription |

    Scenario Outline: the billing of the host refuses the values the credential refuses: <case>
      Then the billing of the host with env '<env>' is refused with "<reason>"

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

    # expected because: « Les commandes qui échouent à cause de l'amont (préflight, plan:spec, dispatcher) nomment cette raison dans leur refus » (journal 284) : de bout en bout, la session, le proxy réel, l'amont simulé
    Scenario: a session whose account the upstream refuses for credit names the reason on its stderr, and no key
      Given a fake Anthropic upstream that refuses every request for credit (400), with its request-id
      And a host process in api-key mode whose operator file runs a command that prints "fake-leak-k1" at its first run and "fake-leak-k2" afterwards
      When the code tool runs one session of code.json over the real auth proxy, which posts one request through it
      Then the session exits with 0, and the proxy answered its request with 400
      And the code tool stderr is the line 'architect-os auth proxy: 1 answer of this session refused; the last: 400 invalid_request_error "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." request-id req_011CSHoEeqs5C35K2UUqR7Fy'
      And the usage log holds the statuses '[400]' and neither "fake-leak-k1" nor "fake-leak-k2"
      And neither "fake-leak-k1" nor "fake-leak-k2" is on the stdout or the stderr of the code tool

    # expected because: un amont fidèle reflète des parties de la requête telles quelles : le jeton de la session, ou la moitié que la session envoie elle-même comme modèle, ne revient ni au journal ni à l'opérateur (relecture de la #303, relecture de ada34f5b)
    Scenario Outline: a session whose upstream names the model it asked for, <part> of its own session token, gets the reason withheld and that part kept nowhere
      Given a fake Anthropic upstream that answers 404 naming the model it received, with its request-id
      And a host process in api-key mode whose operator file runs a command that prints "fake-leak-k1" at its first run and "fake-leak-k2" afterwards
      When the code tool runs one session of code.json over the real auth proxy, which posts one request naming "<part>" of its session token as the model
      Then the session exits with 0, and the proxy answered its request with 404
      And the code tool stderr is the line 'architect-os auth proxy: 1 answer of this session refused; the last: 404 not_found_error message withheld: it carries a credential of the request request-id req_model'
      And "<part>" of the session token is neither in the usage log nor on the stdout or the stderr of the code tool

      Examples:
        | part           |
        | all            |
        | the first half |

    Scenario: a key command whose output is refused stops the session before any proxy, and what it printed reaches no stream
      Given a host process in api-key mode whose operator file runs '["/usr/bin/printf","%s\\n%s\\n","fake-leak-a","fake-leak-b"]'
      When the code tool runs one session of code.json over the real auth proxy, and its failure is reported
      Then the code tool stderr is the line "architect-os code: ISOLATION_UNAVAILABLE: identifiant de l'hôte illisible (API_KEY_COMMAND_OUTPUT_REFUSED: a control or non-ASCII character, or a line ending before the end) : écrire la commande de la clé d'API dans ~/.config/architect-os/api-key-command.json (0600) sur l'hôte"
      And no auth proxy was started for the session
      And neither "fake-leak-a" nor "fake-leak-b" is on the stdout or the stderr of the code tool
