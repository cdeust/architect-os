Feature: the host's report preserves the evidence it can actually present

  Rule: byte budgets and grouping account for every named or omitted observation

    Scenario: a short report counts every omitted place without cutting a place in two
      Given a report with six named observations
      When its byte budget varies over every report length
      Then every budget that can hold the summary and omission count accounts for all six observations

    Scenario: a report with distinct reasons names the failures even when reasons cannot fit
      Given a report with different reasons, an empty reason, and a list
      When its byte budget can hold all of it
      Then the report distinguishes the reasonless observation from an empty diagnostic
      When its byte budget holds the first reason but not the longer reasons
      Then the first diagnostic is retained and the other failed observations are accounted for

  Rule: a witness does not claim that an incomplete run observed a pass

    Background:
      Given a project of one package, whose answer is 41

    Scenario: a change only to production code needs no witness compilation
      When the step of the project sets the answer to 42
      And the host plays the check "witness" of the project
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        The change adds or edits no feature file this check can play: it says nothing of the starting commit.
        """
      And the check of the project compiled 0 trees

    Scenario: a witness with passing steps and a contradictory process result marks the run unestablished
      When the step of the project writes "features/answer.feature":
        """
        Feature: answer
          Scenario: it is 41
            Then the answer is 41
        """
      And the host plays the check "witness" of the project, the runner returning a contradictory exit
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: a runner has no consistent terminal result.
        The code of the starting commit, played with the tests of the change. This check refuses nothing.
        Scenarios the change adds or edits: 0 red, 0 green, 1 not played.
        Run did not establish a pass: "features/answer.feature" line 2 "it is 41"
        """
      And no line the check of the project prints holds "Green, of the change:"

    Scenario: a witness retains an observed red when the runner stops during cleanup but cannot establish a complete run
      When the step of the project writes "features/steps/cleanup.mjs":
        """
        import { AfterAll } from '@cucumber/cucumber';
        AfterAll(() => process.exit(2));
        """
      And the step of the project writes "features/answer.feature":
        """
        Feature: answer
          Scenario: it fails
            Then the answer is 42
          Scenario: it skips itself
            Given a step that skips itself
        """
      And the host plays the check "witness" of the project
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: a runner has no consistent terminal result.
        Scenarios the change adds or edits: 1 red, 0 green, 1 not played.
        Not played: "features/answer.feature" line 4 "it skips itself"
        Red, of the change: "features/answer.feature" line 2 "it fails"
            | the answer is 41
        """

    Scenario: a witness names an unfinished run amid observations that need a database
      When the step of the project writes "features/answer.feature":
        """
        Feature: answer
          Scenario: it is 41
            Then the answer is 41
          @postgres
          Scenario: it requires a database
            Given nothing
        """
      And the host plays the check "witness" of the project, the runner returning a contradictory exit
      Then the check of the project exits with 75 and prints, among its lines and in this order:
        """
        Not established: a runner has no consistent terminal result.
        Scenarios the change adds or edits: 0 red, 0 green, 2 not played.
        Run did not establish a pass: "features/answer.feature" line 2 "it is 41"
        Not played, wholly or in part, since their tag @postgres asks for a database this check does not have:
            "features/answer.feature" line 5 "it requires a database"
        """

    Scenario: a witness explains a case still running when time expires without declaring it red
      When the step of the project writes "features/slow.feature":
        """
        Feature: slow
          Scenario: it passes
            Given nothing
          Scenario: it does not end
            Given a step the limit stops
          Scenario: it is not reached
            Given nothing
        """
      And the host plays the check "witness" of the project, its last scenario running as long as all that was before it, and 1 ms
      Then the check of the project exits with 0 and prints, among its lines and in this order:
        """
        Scenarios the change adds or edits: 0 red, 1 green, 2 not played.
        Not played: "features/slow.feature" line 4 "it does not end"
            | it was still running when the time ended, after more of it than all that was played before it
        Green, of the change:
            "features/slow.feature" line 2 "it passes"
        Not played, wholly or in part, since no time was left:
            "features/slow.feature" line 6 "it is not reached"
        """
