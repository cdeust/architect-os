Feature: The tools of a session whose model the host reaches
  A client in the sandbox has its own Bash, Read, Edit and Write. Without a client, tool-guest.ts serves them there, one
  line for each call. The answers here come from the real program, on a folder of the test: what srt closes around it is
  played by features/sandbox/session-tools.feature.

  Scenario: A command runs in the worktree and answers its exit code and all its output
    Then the tools of a session run a command, its errors and its end included

  Scenario: Nothing of a long output is lost, and no character is cut in two
    Then the tools of a session show a long text by pages that hold all of it

  Scenario: A command that goes on does not hold the session
    Then the tools of a session leave a slow command in the background and keep its end

  Scenario: A file is read only where the profile lets it
    Then the tools of a session read the files of the worktree, never those the profile closes

  Scenario: An edit changes one exact place, or every one
    Then the tools of a session edit an exact text and refuse a doubtful one

  Scenario: A file is written only where the profile lets it
    Then the tools of a session write in the worktree of a Build, and nowhere else

  Scenario: A path that no folder can hold is refused by the rules under its own name
    Then the tools of a session refuse by its name a closed path under a file, and tell the error of an open one

  Scenario: A link to nothing is refused, and named by where it leads
    Then the tools of a session never follow a link to nothing, and name where it leads when the profile closes it

  Scenario: What the system closes is refused in the words of the rules
    Then the tools of a session refuse in the same words what a mode closes and the profile does not

  Scenario: A path that srt closes with a device is refused in the words of the rules
    Then the tools of a session refuse a change to a device, and to what would be under it

  Scenario: A review session writes nothing
    Then the tools of a session refuse every change under the reviewer profile

  Scenario: A call no tool can serve is told to the model, and the session goes on
    Then the tools of a session name what is wrong in a call and serve the next one

  Scenario: A rule the tools cannot read stops them
    Then the tools of a session refuse a profile whose path rules they do not know
