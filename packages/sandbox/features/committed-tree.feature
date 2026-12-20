Feature: what the commit of HEAD records, read from its object store and never from the disk
  `committedTree` (packages/sandbox/src/committed-tree.ts) lists the tree of the commit of HEAD under the paths it is
  given, in one git process, and reads the blobs of the entries it is asked for in one `cat-file --batch`. Nothing that
  the disk or the index holds beside the commit enters. `committedSteps` reads the step folders of such a tree: every
  name under `steps/`, and the step.json and record.json each holds as an ordinary file, in one batch, as strict UTF-8.
  Each scenario runs on a throwaway repository set up by the git of the scenario, never by the reader under test.

  Scenario Outline: what the commit records, whatever the disk holds: <case>
    Given a throwaway repository whose commit holds "<committed>"
    And the throwaway repository then has "<after>"
    When the commit is read in "<root>" for "<paths>"
    Then the commit gives "<entries>", each file with the bytes git shows of it

    Examples:
      | case                                            | committed                    | after              | root | paths | entries                          |
      | a committed file                                | d/a.txt                      | nothing else       | .    | d     | d/a.txt file 8                   |
      | an executable file                              | d/a.txt:x                    | nothing else       | .    | d     | d/a.txt file 8                   |
      | a link is no file                               | d/a.txt d/l:link             | nothing else       | .    | d     | d/a.txt file 8, d/l other        |
      | a submodule is no file                          | d/a.txt d/s:submodule        | nothing else       | .    | d     | d/a.txt file 8, d/s other        |
      | two paths asked, one absent from the commit     | d/a.txt e/b.txt f/c.txt      | nothing else       | .    | d e g | d/a.txt file 8, e/b.txt file 8   |
      | a root below the top of the repository          | d/x/a.txt x/b.txt            | nothing else       | d    | x     | x/a.txt file 10                  |
      | a file changed on the disk                      | d/a.txt                      | changed d/a.txt    | .    | d     | d/a.txt file 8                   |
      | a file removed from the disk                    | d/a.txt                      | removed d/a.txt    | .    | d     | d/a.txt file 8                   |
      | an untracked file beside                        | d/a.txt                      | untracked d/b.txt  | .    | d     | d/a.txt file 8                   |
      | a file staged and not committed                 | d/a.txt                      | staged d/b.txt     | .    | d     | d/a.txt file 8                   |
      | an empty blob, then one that reads as a header  | d/a:empty d/b:header         | nothing else       | .    | d     | d/a file 0, d/b file 48          |

  Scenario Outline: what git said is kept with the failure: <case>
    The words of the failure name the call; what git wrote on its error output goes with it, as `cause`, for the one who
    shows it to bound and escape it.

    Given a throwaway repository whose commit holds "d/a.txt"
    And the throwaway repository then has "<after>"
    When the commit is read in "." for "d", and the bytes of its entries
    Then git said "<said>" on its error output

    Examples:
      | case                    | after         | said                  |
      | no repository           | no repository | not a git repository  |
      | a repository, no commit | no commit     | Not a valid object name HEAD |

  Scenario Outline: the commit is not read: <case>
    Given a throwaway repository whose commit holds "d/a.txt"
    And the throwaway repository then has "<after>"
    When the commit is read in "." for "d", and the bytes of <asked>
    Then the reading of the commit fails with "<error>"

    Examples:
      | case                     | after         | asked            | error                                                                                                            |
      | no repository            | no repository | its entries      | la lecture du commit a échoué : git ls-tree -r -z --format=%(objectmode) %(objectsize) %(objectname)%x09%(path) HEAD -- d |
      | a repository, no commit  | no commit     | its entries      | la lecture du commit a échoué : git ls-tree -r -z --format=%(objectmode) %(objectsize) %(objectname)%x09%(path) HEAD -- d |
      | an object that is absent | nothing else  | an absent object | la lecture du commit a échoué : un objet demandé n'est pas un blob                                               |
      | an object that is a tree | nothing else  | the tree of d    | la lecture du commit a échoué : un objet demandé n'est pas un blob                                               |

  Scenario Outline: the step folders of a commit: <case>
    Given a throwaway repository whose commit holds "<committed>"
    When the step folders of its commit are read
    Then the step folders are "<folders>", read in one batch of "<read>", each text the one git shows

    Examples:
      | case                                          | committed                                                    | folders               | read                                                     |
      | two folders                                   | steps/a/step.json steps/a/record.json steps/b/record.json    | a step record; b record | steps/a/record.json steps/a/step.json steps/b/record.json |
      | a file directly in steps/ is a name, no file  | steps/a/record.json steps/x                                  | a record; x           | steps/a/record.json                                      |
      | a record committed as a link is not read      | steps/a/step.json steps/a/record.json:link                   | a step                | steps/a/step.json                                        |
      | a record one folder deeper is not the record  | steps/a/x/record.json steps/a/step.json                      | a step                | steps/a/step.json                                        |
      | an entry outside steps/ is no step            | reflection/errors.json stepsx/a/record.json steps/a/record.json | a record            | steps/a/record.json                                      |
      | intent beside the terminal record             | steps/_review/a/intent.md steps/a/record.json                | a record              | steps/a/record.json                                      |
      | another folder starting with the same prefix  | steps/_review-x/a/intent.md steps/a/record.json              | _review-x; a record   | steps/a/record.json                                      |
      | a sibling cannot hide or absorb real reviews | steps/_review/a/intent.md steps/_review-x/b/intent.md steps/a/record.json | _review-x; a record | steps/a/record.json                                    |
      | a link in the review tree                     | steps/_review/b/intent.md:link steps/a/record.json           | _review; a record     | steps/a/record.json                                      |
      | a file instead of the review tree             | steps/_review steps/a/record.json                            | _review; a record     | steps/a/record.json                                      |
      | only one part of Spec                         | steps/_review/a/spec.md steps/a/record.json                  | _review; a record     | steps/a/record.json                                      |

  Scenario: a record that is not UTF-8 is refused, never read with replacement characters
    Given a throwaway repository whose commit holds "steps/a/step.json steps/a/record.json:ff"
    Then reading the step folders of its commit fails on a text that is not UTF-8
