Feature: npm run deliver, the command as a whole (the real adapters over a throwaway repository with a bare remote, a scripted client of the forge, the fixture gate and a temporary home)
  The commit "h1" is ahead of the destination "main", at "p0", and records steps/step/record.json. The trial branch is
  "sentinel/gate-1a-step", the work branch "deliver/step". No scenario reaches the network: the remote is a directory,
  and the client of the forge a script that answers from a file. The command runs from a launcher, another checkout of
  the same repository, whose commit records the target description of this repository with the gate of the scenario.

  Background:
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"

  Rule: a run that goes to its end

    Scenario: delivery reads the required producer from the newest effective attempt
      Given the delivery command has its required producer only in the preceding attempt
      When I run the delivery command with "step --until ci"
      Then the delivery command exited 0
      And the delivery command read only job attempts "3, 2" in order

    Scenario Outline: delivery reads every effective job of a planned family on a partial rerun
      Given the <groups> delivery command has a <pair> latest pair with an older <result> lane
      When I run the delivery command with "step --until ci"
      Then the delivery command exited <exit>
      And the delivery command read only job attempts "2, 1" in order

      Examples:
        | groups        | pair     | result  | exit |
        | planned-only  | split    | success | 0    |
        | planned-only  | split    | failure | 1    |
        | planned-only  | complete | failure | 1    |
        | fixed-first   | split    | success | 0    |
        | planned-first | split    | success | 0    |
        | fixed-first   | complete | failure | 1    |
        | planned-first | complete | failure | 1    |

    Scenario: a short historical attempt cannot hide a failed planned lane from delivery
      Given the planned-first delivery command has a complete latest pair with an older failure lane
      And the older delivery attempt returns only one already seen job of three
      When I run the delivery command with "step --until ci"
      Then the delivery command exited 3
      And the delivery command read only job attempts "2, 1" in order
      And the log of the delivery command holds 0 entries

    Scenario: a delivery to its end: the work branch pushed, a pull request opened to main, and main never pushed
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the log of the delivery command holds, in order, the intents "push sentinel/gate-1a-step, push deliver/step, pull request deliver/step, delete sentinel/gate-1a-step"
      And the log of the delivery command, opened again, holds 0 open intents for the step "step"
      And the delivery command printed on its standard output:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"TARGET_SHA","appliedSha256":"TARGET_SHA","requirementsChanged":false,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":1,"polls":1,"run":42},"gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"BODY"}}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        branche d'essai
        porte
        CI
        publication
        rangement
        """
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the log of the delivery command holds 1 entries
      And the scripted forge of the delivery command was asked for 1 new pull request
      And every new pull request the delivery command asked for is asked as no draft
      And the delivery command asked for a pull request from "deliver/step" to "main" titled "Deliver the step step", with the body of the record

    Scenario: a Claude Build with an OpenAI correctness review delivers through the ordinary Gate and CI
      Given the delivery command has a sealed Claude Build with an OpenAI correctness review
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the log of the delivery command holds, in order, the intents "push sentinel/gate-1a-step, push deliver/step, pull request deliver/step, delete sentinel/gate-1a-step"
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the scripted forge of the delivery command was asked for 1 new pull request
      And every new pull request the delivery command asked for is asked as no draft

    Scenario: the OpenAI delivery command reads the private Build proof of this revision
      Given the delivery command has local OpenAI proofs for both roles and the committed record
      And the scripted forge of the delivery command expects a local draft
      When I run the delivery command with "step --draft"
      Then the delivery command exited 0
      And the delivery command has delivered a local draft after its Gate and CI

    Scenario: the explicit local draft still runs the Gate and exact CI, and asks the forge for a draft
      Given the scripted forge of the delivery command expects a local draft
      When I run the delivery command with "step --draft"
      Then the delivery command exited 0
      And the delivery command has delivered a local draft after its Gate and CI
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the scripted forge of the delivery command was asked for 1 new pull request

    Scenario: a target that declares neither CI nor gate: the work branch pushed, the pull request opened, and no trial branch ever pushed
      Given the target description of the delivery command has "appendOnly" set to '[]'
      And the target description of the delivery command has "requires.gate" set to '"none"'
      And the target description of the delivery command has "requires.ci" set to '"none"'
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the delivery command printed on its standard output:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"ADMITTED_SHA","appliedSha256":"APPLIED_SHA","requirementsChanged":true,"identity":"operator"},"checks":["compile","scenarios","witness"],"ci":"none declared","gate":"none declared","published":["deliver/step"],"pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"BODY"}}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        publication
        """
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the scripted forge of the delivery command was asked for no run
      And the log of the delivery command holds 1 entries
      And the delivery command asked for a pull request from "deliver/step" to "main" titled "Deliver the step step", with the body of the record

    Scenario: a target that declares no CI but its gate: the gate judges on the host, and no trial branch is pushed
      Given the target description of the delivery command has "requires.ci" set to '"none"'
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the delivery command printed on its standard output:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"ADMITTED_SHA","appliedSha256":"APPLIED_SHA","requirementsChanged":true,"identity":"operator"},"checks":["compile","scenarios","witness"],"ci":"none declared","gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"BODY"}}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        porte
        publication
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the scripted forge of the delivery command was asked for no run

    Scenario: the same delivery again: no second pull request, the one opened is found
      When I run the delivery command with "step"
      And I run the delivery command with "step"
      Then the delivery command exited 0
      And the delivery command printed on its standard output:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"TARGET_SHA","appliedSha256":"TARGET_SHA","requirementsChanged":false,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":1,"polls":1,"run":42},"gate":"reused","published":[],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":false,"body":"BODY"}}
        """
      And the scripted forge of the delivery command was asked for 1 new pull request
      And the remote of the delivery command holds "main" at the commit "p0"
      And the log of the delivery command holds 2 entries

    Scenario: a pull request whose head the forge shows late: asked again, a poll apart, and found at the commit
      Given the scripted forge of the delivery command shows the new pull request at the parent for 2 reads
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the scripted forge of the delivery command was asked for 1 new pull request
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

    Scenario: a pull request whose head the forge shows at the parent for twenty reads: asked until it is at the commit
      Given the scripted forge of the delivery command shows the new pull request at the parent for 20 reads
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the scripted forge of the delivery command was asked for 1 new pull request
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

    Scenario: a forge that answers the destination already holds the commit: its own reason
      Given the scripted forge of the delivery command answers that the destination holds the commit
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        branche d'essai
        porte
        CI
        publication
        stopped at publication: la destination contient déjà le commit livré
        """

    Scenario: without INIT_CWD, the working directory is the worktree
      When I run the delivery command with "step" from the worktree, without INIT_CWD
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"

    Scenario Outline: until the CI: no branch is moved, no pull request is asked, and the trial branch stays
      When I run the delivery command with "<arguments>"
      Then the delivery command exited 0
      And the delivery command printed on its standard output:
        """
        {"outcome":"ready","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"TARGET_SHA","appliedSha256":"TARGET_SHA","requirementsChanged":false,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":1,"polls":1,"run":42},"gate":"ran","published":[],"base":"p0"}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        branche d'essai
        porte
        CI
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the scripted forge of the delivery command was asked for 0 new pull requests
      And the remote of the delivery command holds "sentinel/gate-1a-step" at the commit "h1"
      And the log of the delivery command holds 1 entries

      Examples:
        | arguments         |
        | step --until ci   |
        | --until ci step   |

    Scenario: started again after --until ci: the gate is not run again, and the delivery ends
      When I run the delivery command with "step --until ci"
      And the gate of the delivery command is red from now on
      And I run the delivery command with "step"
      Then the delivery command exited 0
      And the delivery command printed on its standard output:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"ADMITTED_SHA","appliedSha256":"APPLIED_SHA","requirementsChanged":true,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":1,"polls":1,"run":42},"gate":"reused","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"BODY"}}
        """
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the log of the delivery command holds 2 entries

  Rule: a run that stops

    Scenario: a red gate
      Given the gate of the delivery command is red from now on
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command printed on its standard output:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"ADMITTED_SHA","appliedSha256":"APPLIED_SHA","requirementsChanged":true,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":0,"polls":0},"gate":"ran","published":[],"phase":"porte","reason":"porte rouge"}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        branche d'essai
        porte
        stopped at porte: porte rouge
        """
      And the remote of the delivery command holds "main" at the commit "p0"
      And the log of the delivery command holds 1 entries

    Scenario: a receipt of the gate that names no destination: stopped at the gate, nothing published
      Given the receipt of the gate of the delivery command names no destination
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command printed on its standard output:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"ADMITTED_SHA","appliedSha256":"APPLIED_SHA","requirementsChanged":true,"identity":"operator"},"checks":["compile","scenarios","witness"],"trial":"sentinel/gate-1a-step","ci":{"attempts":0,"polls":0},"gate":"ran","published":[],"phase":"porte","reason":"le verdict de la porte ne nomme pas de destination"}
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests
      And the log of the delivery command holds 1 entries

    Scenario: a tree that is not clean: nothing is pushed
      Given a file of the delivery command worktree changes
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command printed on its standard output:
        """
        {"outcome":"stopped","phase":"préalables","reason":"arbre non propre"}
        """
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: arbre non propre
        """
      And the remote of the delivery command holds "main" at the commit "p0"
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the log of the delivery command holds 0 entries

  Rule: the arguments say the name and where the run ends

    Scenario Outline: the arguments "<arguments>" are read
      Then the delivery arguments "<arguments>" are read as the name "<name>" until "<until>"

      Examples:
        | arguments       | name | until |
        | step            | step | end   |
        | step --until ci | step | ci    |
        | --until ci step | step | ci    |

  Rule: a run that is refused before any act

    Scenario Outline: an argument list that is not one name and perhaps --until ci
      When I run the delivery command with "<arguments>"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: usage: deliver <name> [--until ci | --draft]
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

      Examples:
        | arguments         |
        |                   |
        | step other        |
        | step --until      |
        | step --until end  |
        | step --force      |
        | --force step      |
        | --force           |
        | step --until ci --until ci |
        | --until ci        |
        | --draft           |
        | step --draft --draft |
        | step --until ci --draft |
        | --draft step --until ci |

    Scenario: a descriptive file that the schema refuses
      Given the descriptive file of the delivery command has "pollSeconds" set to 0
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: $.pollSeconds Too small: expected number to be >=1
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

    Scenario Outline: a descriptive file that cannot be read
      Given the descriptive file of the delivery command <file>
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the descriptive file cannot be read
        """

      Examples:
        | file                |
        | is missing          |
        | holds 'not JSON'    |

  Rule: the target description is the one the commit of the launcher records, and it names the repository of the launcher alone

    Scenario: a target description that the schema refuses
      Given the target description of the delivery command has "remote" set to 0
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the target description is refused: $.remote Invalid input: expected string, received number
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

    Scenario Outline: a target description that cannot be read: <description>
      Given the commit of the launcher of the delivery command records <description>
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the target description cannot be read
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

      Examples:
        | description                                            |
        | 'not JSON' as its target description                   |
        | a target description with a byte that is not UTF-8     |

    Scenario Outline: a launcher whose commit records <recorded>: no description is read from its disk
      Given the commit of the launcher of the delivery command records <recorded>
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the commit of the launcher records no target description
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

      Examples:
        | recorded                          |
        | no target description             |
        | a link as its target description  |

    Scenario Outline: a target description of the launcher that is <state> without a commit: refused, never ignored
      Given the target description of the launcher of the delivery command is <state> without a commit
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the target description of the launcher is not the one its commit records
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

      Examples:
        | state                |
        | changed on the disk  |
        | removed from the disk |

    Scenario Outline: <what> of the launcher replaced on the disk by a link to a copy of it: a link is not the recorded file
      Given <what> of the launcher of the delivery command is replaced on the disk by a link to a copy of it, without a commit
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the target description of the launcher is not the one its commit records
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

      Examples:
        | what                                        |
        | the target description                      |
        | the directory of the target description     |

    Scenario: a launcher that is not the top of a checkout of its own: git would answer for the repository around it
      Given the delivery command runs from a launcher unpacked in an ignored directory of the repository to deliver, whose commit records a copy of the description at its root
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the launcher is not the top of a checkout of its own: no target description is read from it
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

    Scenario: a launcher given by a path that ends with a separator is the same checkout
      Given the delivery command is given its launcher by a path that ends with a separator
      When I run the delivery command with "step --until ci"
      Then the delivery command exited 0

    Scenario Outline: a worktree that is not a checkout of the repository of the launcher (<launcher>): nothing is delivered as this repository
      Given the delivery command runs from a launcher <launcher>
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the worktree is not a checkout of the repository of this launcher: no target description names it
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

      Examples:
        | launcher                                                  |
        | of another repository, which commits the same description |
        | whose repository has no commit                            |
        | that is in no repository                                  |

    Scenario: started in a directory that is no checkout: refused the same way
      When I run the delivery command with "step" from a directory that is no checkout, without INIT_CWD
      Then the delivery command exited 2
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the worktree is not a checkout of the repository of this launcher: no target description names it
        """
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

  Rule: a port that throws

    Scenario: a forge that does not answer: the fixed message of the error, never what the program printed
      Given the forge of the delivery command exits 1 for the runs of "h1"
      When I run the delivery command with "step"
      Then the delivery command exited 3
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        préalables
        branche d'essai
        porte
        CI
        architect-os deliver: the forge did not answer: runs (exit code 1)
        """
      And the log of the delivery command holds 0 entries
      And the log of the delivery command holds, in order, the intents "push sentinel/gate-1a-step"
      And the log of the delivery command, opened again, holds 1 open intent for the step "step"

    Scenario: a delivery interrupted by a forge that does not answer is resumed by the next run: one pull request, the trial branch removed, the intents closed
      Given the forge of the delivery command exits 1 for the runs of "h1"
      When I run the delivery command with "step"
      Then the delivery command exited 3
      And the remote of the delivery command holds "sentinel/gate-1a-step" at the commit "h1"
      Given the forge of the delivery command answers the runs of "h1" again
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the log of the delivery command holds 1 entries
      And the log of the delivery command holds, in order, the intents "push sentinel/gate-1a-step, push sentinel/gate-1a-step, push deliver/step, pull request deliver/step, delete sentinel/gate-1a-step"
      And the log of the delivery command, opened again, holds 0 open intents for the step "step"
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"
      And the scripted forge of the delivery command was asked for 1 new pull request

    Scenario: a runtime root that is not an absolute path: the log is refused before any act, and nothing is written
      Given the delivery command is told its runtime root as a path that is not absolute
      When I run the delivery command with "step"
      Then the delivery command exited 3
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the runtime root for the log is not an absolute path
        """
      And the home of the delivery command holds no delivery log
      And the remote of the delivery command has no branch "sentinel/gate-1a-step"

  Rule: the environment of the process is not given to git nor to the client of the forge

    Scenario: a GIT_DIR of the process that names another repository: the commit of the worktree is pushed to its own remote
      Given the process of the delivery command has a GIT_DIR that names another repository
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"

    Scenario: a rewrite of the address of the remote injected by GIT_CONFIG_COUNT: the push still reaches its own remote, and the other receives nothing
      Given the process of the delivery command injects by GIT_CONFIG_COUNT the rewrite of its remote to another remote
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the remote of the delivery command holds "main" at the commit "p0"
      And the other remote of the delivery command holds no branch

    Scenario: a witness program named as GIT_SSH_COMMAND and GIT_ASKPASS is not run by the delivery
      Given the process of the delivery command names a witness program as its GIT_SSH_COMMAND and its GIT_ASKPASS
      And the remote of the delivery command is an address that only ssh could reach
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the witness program of the delivery command has not run

    Scenario: the same witness program is run by a git that is given those variables, so that the scenario above can fail
      Given the process of the delivery command names a witness program as its GIT_SSH_COMMAND and its GIT_ASKPASS
      And the remote of the delivery command is an address that only ssh could reach
      When git is started directly with the environment of the delivery command, witness included
      Then the witness program of the delivery command has run

    Scenario: the client of the forge receives the variables of the list that the process set, and no other
      Given the process of the delivery command has the variable "GH_TOKEN" set to "token-1"
      And the process of the delivery command has the variable "SECRET_ELSEWHERE" set to "secret"
      And the process of the delivery command has the variable "GIT_ASKPASS" set to "/nowhere"
      When I run the delivery command with "step --until ci"
      Then the delivery command exited 0
      And every call of the scripted forge received exactly the variables of the list that the process had set, GH_TOKEN among them

  Rule: the entry point

    Scenario: the dependencies of a process
      When I build the delivery dependencies of a fake process
      Then the delivery dependencies hold what the process gives
      And the delivery dependencies hold git, gh and the timer of node
      And the delivery dependencies hold the descriptive file of this package
      And the delivery dependencies hold this checkout as the launcher, and the path of the target description it commits

    Scenario: cli.ts hands the process to the command
      When I start cli.ts of the delivery command with no argument
      Then cli.ts of the delivery command exited 2 and printed nothing on its standard output

  Rule: target identity, external host target gate security, remote address and forge canonical name

    Scenario: an external host target without a gate is delivered cleanly
      Given the admission receipt of the delivery command points to an external host target with gate "none"
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"

    Scenario: an external host target declaring a gate is refused before any act
      Given the admission receipt of the delivery command points to an external host target with gate "declared"
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

    Scenario: a remote pointing to another repository is refused before any push
      Given the remote of the delivery command points to "https://github.com/other/architect-os.git"
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: le distant ne désigne pas le dépôt de la cible
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

    Scenario: a forge reporting another letter case for the repository is refused before any push
      Given the scripted forge of the delivery command reports canonical name "Cdeust/architect-os"
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: la forge ne connaît pas le dépôt de la cible sous ce nom
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

    Scenario: no receipt is read for a launcher whose checkout does not exist: the authority cannot be judged apart from it
      Given the admission receipt of the delivery command points to an external host target with gate "none"
      And the launcher root of the delivery command does not exist
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: reçu d'admission absent ou refusé
        """
      And the remote of the delivery command has no branch "deliver/step"

    Scenario: a nested repository without an admission receipt stops at préalables with its own reason
      Given the admission authority of the delivery command is empty
      And the worktree of the delivery command holds a nested repository
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: dépôt imbriqué dans l'arbre
        """

    Scenario: a dirty worktree without an admission receipt stops at préalables with its own reason
      Given the admission authority of the delivery command is empty
      And a file of the delivery command worktree changes
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: arbre non propre
        """

    Scenario: a missing step record stops at préalables
      When I run the delivery command with "other"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: enregistrement d'étape absent
        """

    Scenario Outline: a broken step record in the delivery command stops at préalables (<kind>)
      Given the committed step record of the delivery command is "<kind>"
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: <reason>
        """

      Examples:
        | kind                      | reason                                                 |
        | not JSON                  | enregistrement d'étape refusé                          |
        | for another step          | enregistrement d'étape refusé                          |
        | without admission digest  | l'enregistrement ne nomme pas de reçu d'admission      |

    Scenario: a missing admission receipt stops at préalables
      Given the admission authority of the delivery command is empty
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: reçu d'admission absent ou refusé
        """
