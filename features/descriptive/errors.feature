Feature: the base of errors owes nothing to the gate
  reflection/errors.json (docs/design/orchestration-fable-5-2.md, §4) is written by `npm run reflect` and kept by a
  reviewed commit. The gate loads it in the one form the host writes, checks that every step it says it reflected is a
  refused step of steps/, and turns red on an error seen in two steps or more that carries no check: a defect seen twice
  becomes a check, or the change does not pass.

  Scenario: the committed base of errors loads, every reflected step is a refused step of steps/, and no check is owed
    Given the committed base of errors, read against the step folders of the repository
    Then the base of errors owes the gate nothing

  Scenario Outline: a copy of the base of errors is red at the gate: <defect>
    Given a copy of the committed base of errors with <defect>, read against the step folders of the repository
    Then the base of errors owes the gate "<reason>"

    Examples:
      | defect                                                                        | reason                                                         |
      | an entry seen in the first two refused steps, no check                        | E-0001 is seen in <first>, <second> and has no check           |
      | an entry seen in the first two refused steps, with a check no step policy runs | E-0001 check e-0001 is not run by any committed step policy    |
      | a reflected step that has no step folder                                      | absent-step has no step folder                                 |
      | a reflected step that passed                                                  | <passed> is a step that passed                                 |

  Scenario: a copy whose entry seen twice carries its check owes nothing
    Given a copy of the committed base of errors with an entry seen in the first two refused steps, and its check, read against the step folders of the repository
    Then the base of errors owes the gate nothing

  Scenario: a copy that the schema refuses is refused at the gate with its reason
    Given a copy of the committed base of errors with an unknown field, read against the step folders of the repository
    Then the base of errors is refused at the gate, because "Unrecognized key"
