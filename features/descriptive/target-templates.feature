Feature: the files a repository commits to be worked by the loop (§510)
  plugins/architect-os/templates/target holds them, filled for Pygments. LAUNCHER_COMMIT stands for the one value nobody can
  write beforehand: the commit of Architect OS the target calls. The rules are read on the parsed files and on the workflows
  they call, and each one has a broken copy.

  Scenario: the committed files hold every rule
    Then the files of a target hold every rule

  Scenario Outline: a copy <kind> is refused: "<rule>"
    Then a copy of the files of a target <kind> is refused with "<rule>"

    Examples:
      | kind                                                        | rule                                                 |
      | without the workflow of the maintainer's branch             | the files are those the loop owns                    |
      | with a file the loop would publish to a maintainer          | the files are those the loop owns                    |
      | whose entry takes a secret                                  | the entry is the one of the loop                     |
      | whose stage waits for another workflow                      | the events are those of the loop                     |
      | whose stage starts on a pull request                        | the events are those of the loop                     |
      | whose maintainer's branch follows another branch            | the events are those of the loop                     |
      | whose form has no intent                                    | the events are those of the loop                     |
      | whose form can be sent by anyone                            | the owner alone sends the form                       |
      | that calls the last commit of a branch                      | each call is frozen, and names its commit            |
      | whose form calls the last commit of a branch                | each call is frozen, and names its commit            |
      | whose maintainer's branch calls the last commit of a branch | each call is frozen, and names its commit            |
      | whose stage names another commit than the one it calls      | each call is frozen, and names its commit            |
      | that calls one commit and names another                     | each call is frozen, and names its commit            |
      | whose maintainer's branch names no commit                   | each call is frozen, and names its commit            |
      | that calls a file the loop does not have                    | each call gives what the called file declares        |
      | that does not pass the subscription                         | each call gives what the called file declares        |
      | that passes a secret nobody asked for                       | each call gives what the called file declares        |
      | that passes one secret under the name of another            | each call gives what the called file declares        |
      | that gives a call fewer permissions than its jobs ask for   | each call has the permissions of its jobs, no more   |
      | that gives a call more permissions than its jobs ask for    | each call has the permissions of its jobs, no more   |
      | whose workflow has permissions of its own                   | each call has the permissions of its jobs, no more   |
      | whose job has another name                                  | the job that calls the stage has the name a delivery reads |
      | whose stage waits in the group of the called file           | no caller has a concurrency group                    |
      | whose description the schema refuses                        | the description is one the loop reads                |
      | whose trial branch has a slash                              | the description is one the loop reads                |
      | whose check is played by the Python of the machine          | the checks are played by the installed environment   |
      | whose preparation installs any version                      | the preparation installs exact versions, never built |
      | whose preparation builds a package                          | the preparation installs exact versions, never built |
      | whose ledger is broken                                      | the ledger of errors is one the Step reads           |
