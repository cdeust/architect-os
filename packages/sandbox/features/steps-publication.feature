Feature: steps/<name> is published with one rename
  The host prepares the folder of a step beside its name, in steps/, writes and synchronises every file there, then
  gives it its name with one rename (docs/design/orchestration-fable-5-2.md §14, « La publication de `steps/<nom>` se
  prépare à côté puis se pose d'un seul renommage »). A reader sees nothing or the whole folder; a death of the host
  leaves no steps/<name>, and the folder it prepared is ignored by the repository.

  # expected because: « Une publication écrite fichier par fichier peut rester à moitié faite, et le nom est alors refusé pour toujours » (§14): at the instant of the rename, steps/<name> is absent and the prepared folder holds every file, whole
  Scenario: at the rename, steps/demo is absent and the prepared folder beside it holds every file, whole
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host publishes "demo" with "brief.md=Brief\n" and "record.json={}\n", observed at the rename
    Then at the rename, "steps/demo" was absent
    And at the rename, the prepared folder held exactly "brief.md record.json", with "brief.md" reading "Brief\n"
    And at the rename, git saw nothing untracked in steps/
    And the directory steps/ of the repository holds exactly "demo"
    And git sees "steps/demo/brief.md" and "steps/demo/record.json" as untracked

  # expected because: a rename is durable only after the bytes it names: each file is synchronised, then the prepared folder, before the rename; steps/ after it, so that the name survives a power cut
  Scenario: every file and the prepared folder are synchronised before the rename, and steps/ after it
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host publishes "demo" with "brief.md=Brief\n" and "record.json={}\n", its durability gestures logged
    Then the gestures were, in order:
      | sync <prepared>/brief.md    |
      | sync <prepared>/record.json |
      | sync <prepared>             |
      | rename <prepared> demo      |
      | sync steps                  |

  # expected because: a death of the host just before the rename is the state observed at the rename: no steps/<name>, and git ignores the prepared folder, so the rule of steps/, the fingerprint and the commit of the pass never read it
  Scenario: a death of the host just before the rename leaves no steps/demo, and nothing git would commit
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host dies at the rename while publishing "demo" with "brief.md=Brief\n"
    Then the entry "steps/demo" of the repository is absent
    And git sees nothing untracked in steps/
    And the real steps folder of that repository says that "demo" does not exist

  # expected because: « sans jamais remplacer un fichier ni un dossier qui en porte un »: an entry planted between the last check and the rename makes the rename fail; it stays as it was, and the prepared folder goes
  Scenario Outline: <kind> planted at steps/demo just before the rename is not replaced
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When <kind> is planted at "steps/demo" just before the rename of "demo"
    Then the publication of "demo" is refused with "steps/demo existe déjà"
    And the planted entry "steps/demo" is still <kind>
    And the directory steps/ of the repository holds exactly "demo"

    Examples:
      | kind                        |
      | a file                      |
      | a dangling link             |
      | a directory holding a file  |
      | a link to a directory       |

  # expected because: rename replaces an empty directory; one planted between the check and the rename carries nothing, and the folder published in its place is whole
  Scenario: an empty directory planted at steps/demo just before the rename is replaced by the whole folder
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When an empty directory is planted at "steps/demo" just before the rename of "demo"
    Then the directory steps/ of the repository holds exactly "demo"
    And the repository holds "steps/demo/brief.md" reading "Brief\n"

  # expected because: a rename that fails for another reason (the volume is gone) is not a « déjà » refusal: its error passes as it is, and the prepared folder goes
  Scenario: a rename that fails with an I/O error passes its error, and leaves neither steps/demo nor the prepared folder
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the rename of "demo" fails with "EIO"
    Then the publication of "demo" failed with the code "EIO"
    And the directory steps/ of the repository holds exactly ""

  # expected because: a rename refused because something is at the name (POSIX: ENOTEMPTY or EEXIST for a directory that is not empty, ENOTDIR for a file or a link) is the « déjà » refusal, and the prepared folder goes
  Scenario Outline: a rename that fails with <code> is refused as already published, and leaves no prepared folder
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the rename of "demo" fails with "<code>"
    Then the publication of "demo" is refused with "steps/demo existe déjà"
    And the directory steps/ of the repository holds exactly ""

    Examples:
      | code      |
      | ENOTEMPTY |
      | EEXIST    |
      | ENOTDIR   |

  # expected because: each file written and each folder synchronised is closed once the publication ends, whether it succeeds or fails
  Scenario Outline: a publication that <outcome> leaves no descriptor open
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host publishes "demo" with "brief.md=Brief\n" and a rename that <outcome>, counting its open descriptors
    Then the publication left as many descriptors open as before it

    Examples:
      | outcome  |
      | succeeds |
      | fails    |

  # expected because: « synchronise un descripteur ouvert »: the sync of the host reaches the system, which refuses a descriptor that is closed
  Scenario: the sync of the host refuses a descriptor that is closed
    Then the sync of the host refuses a closed descriptor with "EBADF"

  # expected because: a file name of the folder enters a path: one that is not a plain component is refused before anything is written
  Scenario Outline: a file named "<file>" is refused before anything is written
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host publishes "demo" with a file named "<file>"
    Then the publication of "demo" is refused with "nom de fichier publié refusé"
    And the directory steps/ of the repository holds exactly ""

    Examples:
      | file        |
      | a/b.md      |
      | ..          |
      | .           |
      |             |
      | nul\u0000.md |

  # expected because: the published folder is 0755 and its files 0644 whatever the umask of the process (aos sets 077)
  Scenario: the folder and its files are readable by all, under the umask 077
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    When the host publishes "demo" with "brief.md=Brief\n" under the umask 077
    Then the entry "steps/demo" of the repository has the mode 0755
    And the entry "steps/demo/brief.md" of the repository has the mode 0644

  # expected because: journal §333, the folder of the gates already holds intent.md, spec.md and plan.md, committed: the first pass of the series adds its files there, each by a new link, record.json last, so that its presence says the folder is whole; nothing of the gates is replaced; the folder is synchronised after, so that its new names survive a power cut
  Scenario: the folder of the gates receives each file of the pass by a new link, record.json last, keeps its gates, and is synchronised
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    And the folder "steps/demo" of the repository holds the gates "intent.md spec.md plan.md"
    When the host publishes "demo" with "record.json={}\n" and "brief.md=Brief\n", its links logged
    Then the links were, in order:
      | link <prepared>/brief.md demo/brief.md       |
      | link <prepared>/record.json demo/record.json |
      | sync demo                                    |
    And the directory "steps/demo" of the repository holds exactly "brief.md intent.md plan.md record.json spec.md"
    And the repository holds "steps/demo/spec.md" reading "the gate spec.md\n"
    And the repository holds "steps/demo/brief.md" reading "Brief\n"
    And the entry "steps/demo/brief.md" of the repository has the mode 644
    And the directory steps/ of the repository holds exactly "demo"

  # expected because: « sans jamais remplacer un fichier ni un dossier qui en porte un » (§14): a folder at the name is received only when it holds the three gates and nothing else
  Scenario Outline: a folder at the name that is not the folder of the gates is refused: <files>
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    And the folder "steps/demo" of the repository holds the gates "<files>"
    When the host publishes "demo" with "record.json={}\n" and "brief.md=Brief\n", its links logged
    Then the publication of "demo" is refused with "steps/demo existe déjà"
    And the links were, in order:
      | none |
    And the directory steps/ of the repository holds exactly "demo"

    Examples:
      | files                              |
      | intent.md spec.md                  |
      | intent.md spec.md plan.md brief.md |
      | brief.md                           |

  # expected because: a link that finds its name taken (EEXIST) refuses the whole publication: the links already made go, so that no partial pass is left beside the gates
  Scenario Outline: a link that fails with <code> undoes the links made before it, and leaves no prepared folder
    Given a repository whose .gitignore is the committed one, with steps/ prepared
    And the folder "steps/demo" of the repository holds the gates "intent.md spec.md plan.md"
    When the link of "record.json" fails with "<code>" while publishing "demo" with "record.json={}\n" and "brief.md=Brief\n"
    Then the publication of "demo" <outcome>
    And the directory "steps/demo" of the repository holds exactly "intent.md plan.md spec.md"
    And the directory steps/ of the repository holds exactly "demo"

    Examples:
      | code   | outcome                                  |
      | EEXIST | is refused with "steps/demo existe déjà" |
      | EIO    | failed with the code "EIO"               |
