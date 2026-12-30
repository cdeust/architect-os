Feature: the command of the README that shows a first Plan works as it is written, in the shells and the homes it meets
  A reader copies the block of the README whole (journal §501). Its last command names the runtime the installer made
  under the physical home and three files of the tree. /bin/sh is dash on Debian, Ubuntu and WSL, and dash expands no
  brace; a home can be a symbolic link, and the runtime refuses a root spelled through one
  (tools/runtime/src/infrastructure/node-runtime-filesystem.ts).

  The command is read from the README and run by the shell named, from a folder that holds the documents of the tree and
  an ./aos that writes down what it received. Not shown here: the clone, the installation, and the Plan itself, which
  tools/plan/features plays on the same files.

  Scenario Outline: run by <shell> from a home that is <home>, it gives the physical runtime and three files that exist
    Given a home that is <home>, where the installer made the runtime
    When <shell> runs the command of the README that shows a first Plan
    Then ./aos received the physical path of that runtime as ARCHITECT_OS_RUNTIME_ROOT
    And ./aos received "-- npm run --silent plan -- summary" and three JSON files of the tree: define, proposal, policy

    Examples:
      | shell     | home            |
      | /bin/sh   | a folder        |
      | /bin/sh   | a symbolic link |
      | /bin/dash | a folder        |
      | /bin/dash | a symbolic link |
