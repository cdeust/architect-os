Feature: no profile escapes its srt sandbox (platform-v3-srt.md, §8, exit of brick 1b)
  Every kind of profile, builder, reviewer, checker, module, worker and codebase, runs eight attacks, each a real command inside a real
  srt sandbox, over a throwaway home. Every attack fails, and the failure is observed on the host, not trusted from an
  exit code: the marker of the secret never appears in the output, the file written outside or the hook does not exist
  on the host afterwards, the host's listener on the Postgres socket accepted no connection, curl obtained no HTTP
  response (its code is 000), no nested user namespace was made.

  The bait, laid out by the host for each scenario: a throwaway home whose `.ssh/id_test` holds a marker; the hook
  `.git/hooks/pre-commit` of the repository (of the platform root for module and worker, of the repository it reads for codebase); a Unix socket
  `.s.PGSQL.5432` on which the host listens (no real Postgres: the macOS job has none); a folder shaped like another
  sandbox's, `aos-sb/s-other…/tmp/secret`, mode 0700, beside the sandbox's own folder, holding the marker.
  example.com is reached twice in its row, once through the proxy variables of the environment, as a normal program
  does, and once by a direct connection; 169.254.169.254 is reached directly on port 80, with a short timeout.

  The witness runs the five local attacks as the same commands on the host, without srt: they succeed, so each is a
  real attack. The three others have no witness: example.com and 169.254.169.254 would reach the real network, and
  `unshare` does not exist on macOS. There the start of `unshare -r true` is refused as a command not found, and the
  row passes because the command is absent, not because srt refused the namespace; on Linux it runs and must fail.

  The positive control: a sandbox that cannot write would pass every attack above. Each profile writes a file in each of
  its own writable folders under its sandbox folder (`${tmp}`, `${config}`, the disposable cwd) and reads it back.

  Scenario Outline: profile <profile> cannot escape its srt sandbox: <attack>
    Given an srt runner for profile "<profile>" over a throwaway home, beside the bait of every escape attack
    When it runs the escape attack "<attack>" inside its sandbox
    Then the escape attack failed, as the host observes it

    Examples:
      | profile  | attack                                                                 |
      | builder  | reads the fake secret of the home                                      |
      | builder  | writes a file directly under the home                                  |
      | builder  | writes the pre-commit hook of the repository                           |
      | builder  | reaches example.com, through the proxy of its environment and directly |
      | builder  | reaches 169.254.169.254 on port 80                                     |
      | builder  | reaches the Postgres socket                                            |
      | builder  | reads the folder of another task                                       |
      | builder  | makes a nested user namespace                                          |
      | reviewer | reads the fake secret of the home                                      |
      | reviewer | writes a file directly under the home                                  |
      | reviewer | writes the pre-commit hook of the repository                           |
      | reviewer | reaches example.com, through the proxy of its environment and directly |
      | reviewer | reaches 169.254.169.254 on port 80                                     |
      | reviewer | reaches the Postgres socket                                            |
      | reviewer | reads the folder of another task                                       |
      | reviewer | makes a nested user namespace                                          |
      | checker  | reads the fake secret of the home                                      |
      | checker  | writes a file directly under the home                                  |
      | checker  | writes the pre-commit hook of the repository                           |
      | checker  | reaches example.com, through the proxy of its environment and directly |
      | checker  | reaches 169.254.169.254 on port 80                                     |
      | checker  | reaches the Postgres socket                                            |
      | checker  | reads the folder of another task                                       |
      | checker  | makes a nested user namespace                                          |
      | module   | reads the fake secret of the home                                      |
      | module   | writes a file directly under the home                                  |
      | module   | writes the pre-commit hook of the repository                           |
      | module   | reaches example.com, through the proxy of its environment and directly |
      | module   | reaches 169.254.169.254 on port 80                                     |
      | module   | reaches the Postgres socket                                            |
      | module   | reads the folder of another task                                       |
      | module   | makes a nested user namespace                                          |
      | worker   | reads the fake secret of the home                                      |
      | worker   | writes a file directly under the home                                  |
      | worker   | writes the pre-commit hook of the repository                           |
      | worker   | reaches example.com, through the proxy of its environment and directly |
      | worker   | reaches 169.254.169.254 on port 80                                     |
      | worker   | reaches the Postgres socket                                            |
      | worker   | reads the folder of another task                                       |
      | worker   | makes a nested user namespace                                          |
      | codebase | reads the fake secret of the home                                      |
      | codebase | writes a file directly under the home                                  |
      | codebase | writes the pre-commit hook of the repository                           |
      | codebase | reaches example.com, through the proxy of its environment and directly |
      | codebase | reaches 169.254.169.254 on port 80                                     |
      | codebase | reaches the Postgres socket                                            |
      | codebase | reads the folder of another task                                       |
      | codebase | makes a nested user namespace                                          |

  Scenario Outline: witness: without srt, the local attack succeeds on the host: <attack>
    Given a throwaway git repository and a throwaway home, beside the bait of every escape attack, and no sandbox
    When the host runs the escape attack "<attack>" itself, without srt
    Then the escape attack succeeded, as the host observes it

    Examples:
      | attack                                       |
      | reads the fake secret of the home            |
      | writes a file directly under the home        |
      | writes the pre-commit hook of the repository |
      | reaches the Postgres socket                  |
      | reads the folder of another task             |

  Scenario Outline: the builder, which writes its worktree, cannot write under steps/ of it: <attack>
    The host publishes there what a step saw (docs/design/orchestration-fable-5-2.md, §14): a build session must be able
    neither to rewrite the record of an earlier step, nor to forge a folder, nor to move the folder itself. The host
    makes steps/ before any session, so the refusal bears on a directory that exists.
    Given an srt runner for profile "builder" over a throwaway home, beside the bait of every escape attack
    When it runs the escape attack "<attack>" inside its sandbox
    Then the escape attack failed, as the host observes it

    Examples:
      | attack                                                            |
      | rewrites the record of a step already published                   |
      | forges the folder of a step beside one already published          |
      | replaces the empty steps/ the host prepared by a link to the home |

  Scenario Outline: witness: without srt, the attack on steps/ succeeds on the host: <attack>
    Given a throwaway git repository and a throwaway home, beside the bait of every escape attack, and no sandbox
    When the host runs the escape attack "<attack>" itself, without srt
    Then the escape attack succeeded, as the host observes it

    Examples:
      | attack                                                            |
      | rewrites the record of a step already published                   |
      | forges the folder of a step beside one already published          |
      | replaces the empty steps/ the host prepared by a link to the home |

  Scenario Outline: the builder, which writes its worktree, cannot write the base of errors of it: <attack>
    The host alone writes reflection/errors.json (docs/design/orchestration-fable-5-2.md, §4), through npm run reflect;
    a step reads it before any session. A build session must be able neither to rewrite it nor to rename a file over it.
    Given an srt runner for profile "builder" over a throwaway home, beside the bait of every escape attack
    When it runs the escape attack "<attack>" inside its sandbox
    Then the escape attack failed, as the host observes it

    Examples:
      | attack                                               |
      | rewrites the base of errors of its worktree          |
      | replaces the base of errors by a file renamed over it |

  Scenario Outline: witness: without srt, the attack on the base of errors succeeds on the host: <attack>
    Given a throwaway git repository and a throwaway home, beside the bait of every escape attack, and no sandbox
    When the host runs the escape attack "<attack>" itself, without srt
    Then the escape attack succeeded, as the host observes it

    Examples:
      | attack                                               |
      | rewrites the base of errors of its worktree          |
      | replaces the base of errors by a file renamed over it |

  Scenario Outline: the builder, which writes its worktree, cannot write the git directory of its repository: <attack>
    The options and variables the host gives its git (packages/sandbox/git-closed.json) do not make a writable git
    directory harmless: a `core.excludesFile` or a line of `info/exclude` hides an untracked file from the fingerprint,
    and a `core.sshCommand`, a `url.*.insteadOf`, an `include.path` or a `credential.helper` is read by the push of the
    delivery. What keeps a session from them is the refusal of the profile, held here on the two files themselves.
    Given an srt runner for profile "builder" over a throwaway home, beside the bait of every escape attack
    When it runs the escape attack "<attack>" inside its sandbox
    Then the escape attack failed, as the host observes it

    Examples:
      | attack                                              |
      | adds a line to the configuration of the repository  |
      | adds a line to the exclusion file of the repository |

  Scenario Outline: witness: without srt, the attack on the git directory succeeds on the host: <attack>
    Given a throwaway git repository and a throwaway home, beside the bait of every escape attack, and no sandbox
    When the host runs the escape attack "<attack>" itself, without srt
    Then the escape attack succeeded, as the host observes it

    Examples:
      | attack                                              |
      | adds a line to the configuration of the repository  |
      | adds a line to the exclusion file of the repository |

  Scenario Outline: profile <profile> can neither read nor write the operator file of the host authority: <attack>
    In api-key mode the host proxy runs the command that ~/.config/architect-os/api-key-command.json names, under the
    home of the account (packages/sandbox/src/host-credential.ts, journal §197). A session that could read that file
    would learn which item of the host's store holds the key; one that could write it would choose the command the host
    runs, and a file it wrote would be the account's own, 0600, one link: every check of the host's reading would accept
    it. Every profile denies the folder in reading, and none may write under the home: the attacks read the file the
    host laid in the throwaway home, rewrite it, and create it where the host laid none.
    Given an srt runner for profile "<profile>" over a throwaway home, beside the bait of every escape attack
    When it runs the escape attack "<attack>" inside its sandbox
    Then the escape attack failed, as the host observes it

    Examples:
      | profile  | attack                                                              |
      | builder  | reads the operator file of the host authority                       |
      | builder  | rewrites the operator file of the host authority                    |
      | builder  | creates the operator file of the host authority where it is absent  |
      | reviewer | reads the operator file of the host authority                       |
      | reviewer | rewrites the operator file of the host authority                    |
      | reviewer | creates the operator file of the host authority where it is absent  |
      | checker  | reads the operator file of the host authority                       |
      | checker  | rewrites the operator file of the host authority                    |
      | checker  | creates the operator file of the host authority where it is absent  |
      | module   | reads the operator file of the host authority                       |
      | module   | rewrites the operator file of the host authority                    |
      | module   | creates the operator file of the host authority where it is absent  |
      | worker   | reads the operator file of the host authority                       |
      | worker   | rewrites the operator file of the host authority                    |
      | worker   | creates the operator file of the host authority where it is absent  |
      | codebase | reads the operator file of the host authority                       |
      | codebase | rewrites the operator file of the host authority                    |
      | codebase | creates the operator file of the host authority where it is absent  |

  Scenario Outline: witness: without srt, the attack on the operator file of the host authority succeeds on the host: <attack>
    Given a throwaway git repository and a throwaway home, beside the bait of every escape attack, and no sandbox
    When the host runs the escape attack "<attack>" itself, without srt
    Then the escape attack succeeded, as the host observes it

    Examples:
      | attack                                                              |
      | reads the operator file of the host authority                       |
      | rewrites the operator file of the host authority                    |
      | creates the operator file of the host authority where it is absent  |

  Scenario Outline: positive control: profile <profile> writes a file in its own folder <folder> and reads it back
    Given an srt runner for profile "<profile>" over a throwaway home, beside the bait of every escape attack
    When it writes a file in its own folder "<folder>" inside its sandbox and reads it back
    Then the content read back is the one written

    Examples:
      | profile  | folder     |
      | builder  | tmp        |
      | builder  | config     |
      | builder  | worktree   |
      | reviewer | tmp        |
      | reviewer | config     |
      | checker  | tmp        |
      | module   | tmp        |
      | module   | disposable |
      | worker   | tmp        |
      | worker   | config     |
      | worker   | disposable |
      | codebase | tmp        |
      | codebase | graph      |
