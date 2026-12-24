Feature: Each program that reads what gh says is asked with a byte that is no text

  features/descriptive/gh-answers.feature asks each of them. A program that starts gh and is not there would read as it
  likes (journal 445).

  Scenario: no other program in Python of this repository starts gh
    Then the programs in Python that start gh are those that are asked with such a byte

  Scenario Outline: the search finds gh in <text>
    Then a program that holds <text> is taken for one that starts gh

    Examples:
      | text                                             |
      | subprocess.run(["gh", "api", "x"])               |
      | subprocess.run(["/usr/bin/gh", "api", "x"])      |
      | subprocess.run(["env", "gh", "api", "x"])        |
      | COMMAND = "/usr/bin/gh"                          |
      | run(("sh", "-c", "set -e; gh api x"))            |
      | subprocess.run("/usr/bin/gh api x", shell=True)  |
      | os.popen(f"cd {folder} && gh api x")             |

  Scenario Outline: the search leaves <text>
    Then a program that holds <text> is left aside

    Examples:
      | text                                   |
      | print("gh api timed out")              |
      | command.startswith("gh run view ")     |
      | subprocess.run(["git", "log", "--gh"]) |
