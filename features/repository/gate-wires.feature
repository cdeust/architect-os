Feature: Each value that one job of the gate gives another is what its reader takes
  GitHub carries any text from the step that writes it to the variable that reads it. The kind of a value is told by the
  command that writes it, the kind of a variable by the program that reads it (features/support/workflow-wires.ts): the
  list of the jobs of a matrix, one of its members and their count are three kinds.
  features/repository/gate-chain.feature plays the same jobs and holds each real value to its kind.

  Scenario: the values that the committed jobs of the gate give each other
    Then every value of the jobs of "gate-run.yml" is one that its reader takes

  Scenario Outline: a variable is refused when it is given <what>
    Then with "<variable>" given "<other>" in "gate-run.yml", the place "<place>" is refused: it is given "<shape>"

    Examples:
      | what                                       | variable            | other                                  | place                                                            | shape                         |
      | an artifact, where a list is read          | AOS_CUCUMBER_SHARDS | needs.gate-linux-plan.outputs.artifact | gate-linux: Gate                                                 | <artifact of gate-linux-plan> |
      | the list of other jobs                     | AOS_CUCUMBER_SHARDS | steps.jobs.outputs.lanes               | gate-linux: Gate                                                 | <listed lanes>                |
      | a list, where a count is read              | AOS_SHARDS          | needs.gate-linux-plan.outputs.suite    | gate-linux-cucumber-<one of suite>: Run the functional suite lot | <listed suite>                |
      | a count, where one of the jobs is read     | AOS_SHARD           | strategy.job-total                     | gate-linux-cucumber-<one of suite>: Run the functional suite lot | <count of suite>              |
      | the list of another stage                  | AOS_ANNOUNCED_FIRST | needs.gate-linux-plan.outputs.suite    | gate-linux: Judge every mutant from the files of its producers   | <listed suite>                |
      | the result of another stage                | LANES_RESULT        | needs.gate-linux-plan.result           | gate-linux-admission: Decide on the results of the producers     | <result of gate-linux-plan>   |
      | the commit that judges, not the judged one | COMMIT              | needs.gate-linux-proof.outputs.judge   | gate-linux-record: Write the manifest and what its record says   | <commit of the judge>         |
      | the number of a job of another stage       | AOS_LEFT            | inputs.number                          | gate-linux-unit-<one of units> / work: Do this part of the work  | <one of units>                |

  Scenario Outline: a copy of the jobs is refused where <fault>
    Then a copy of "gate-run.yml" where '<written>' becomes '<other>' is refused with "<reason>"

    Examples:
      | fault                                      | written                                                                                                     | other                                                         | reason                                                                                                                                  |
      | a step reads an output that nothing writes | steps.jobs.outputs.first                                                                                    | steps.jobs.outputs.firsts                                     | gate-linux-plan: its outputs: steps.jobs.outputs.firsts: nothing writes it                                                              |
      | a step reads one that comes after it       | AOS_CUCUMBER_SHARDS: ${{ steps.jobs.outputs.suite }}                                                        | AOS_CUCUMBER_SHARDS: ${{ steps.exports.outputs.reports }}     | gate-linux: Gate: steps.exports.outputs.reports: nothing gives it before this place                                                     |
      | a job reads one that it does not wait for  | needs: [gate-linux-plan, gate-linux-units, gate-linux-admission]                                            | needs: [gate-linux-units, gate-linux-admission]               | gate-linux: Judge every mutant from the files of its producers: needs.gate-linux-plan.outputs.suite: nothing gives it before this place |
      | a matrix is given an artifact              | fromJSON(needs.gate-linux-units.outputs.units)                                                              | fromJSON(needs.gate-linux-units.outputs.artifact)             | gate-linux-unit: the matrix unit is given <artifact of gate-linux-units>                                                                |
      | a condition compares with what never comes | needs.gate-linux-proof.outputs.proved ==                                                                    | needs.gate-linux-proof.outputs.attempt ==                     | gate-linux-record: needs.gate-linux-proof.outputs.attempt is never 'true'                                                               |
      | a variable has no reader declared          | ADMISSION: ${{                                                                                              | ADMITTED: ${{                                                 | gate-linux: Require all producers: ADMITTED has no reader                                                                               |
      | no command reads the variable              | --shard "$AOS_SHARD/$AOS_SHARDS"                                                                            | --shard "$AOS_SHARD/8"                                        | gate-linux-cucumber-<one of suite>: Run the functional suite lot: nothing reads AOS_SHARDS                                              |
      | a job works from less than it needs        | ${{ needs.gate-linux-plan.outputs.artifact }},${{ needs.gate-linux-evidence.outputs.artifact }}\n      left | ${{ needs.gate-linux-evidence.outputs.artifact }}\n      left | gate-linux-lane-<one of lanes>: given is given <artifact of gate-linux-evidence>                                                        |
      | an upload is taken from a download         | ${{ steps.exports.outputs.reports }}/first-run.json                                                         | ${{ steps.producers.outputs.path }}/first-run.json            | gate-linux-evidence: Upload the first run: path is given <download directory>/first-run.json                                            |
