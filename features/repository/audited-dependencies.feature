Feature: The weekly audit reads every dependency of the tree (journal §440, issue 328)
  The job `advisories` of watch.yml runs `npm audit` at the root, which reads one file: the package-lock.json beside it.
  A second one, bench/package-lock.json, held a critical advisory and a high one that no run ever said. So the tree has
  one lock of npm, and every package that depends on another is the root or one of its workspaces, which that lock holds.
  The lock of Bazel (rattle/MODULE.bazel.lock) is of another kind: npm audits nothing in it, and its modules are held by
  their digests (docs/design/journal/430.md).

  Scenario: one lock holds the dependencies of every package
    Then the tree has the lock "package-lock.json" alone, and every package with dependencies is held by it

  Scenario Outline: a tree with <change> is refused, since the audit would not read it
    Then the lists of the tree with <change> are refused

    Examples:
      | change                                        |
      | a second lock of npm                          |
      | a shrinkwrap of npm                           |
      | a lock of another package manager             |
      | a package that is no workspace                |
      | a workspace that the lock does not hold       |
      | a workspace whose dependencies the lock lacks |
