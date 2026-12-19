Feature: npm run loop, the entry point (cli.ts only hands the process to main.ts)

  # expected because: journal §336, the entry gives the command the arguments after the script, the environment of the
  # job, its files and its streams, and the forge of GitHub
  Scenario: the dependencies of a process
    When I build the loop dependencies of a fake process with the arguments "node cli.ts decide"
    Then the loop dependencies hold the arguments "decide" and the environment of that process
    And the loop dependencies read and append the files of the job, write to the streams of that process and read the forge of GitHub
