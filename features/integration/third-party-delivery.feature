Feature: Offline end-to-end delivery of a Step to a third-party repository
  Define, Plan, admit with a third-party target description, Step with scripted sessions, and Deliver to a local bare
  repository and a scripted forge client run together offline on a third-party fixture tree, and open a pull request
  whose body is written for a stranger (D4 §2.8, §6 commit 6). The fixture repository holds a REVIEW.md at its
  destination and the scripted build rewrites it: the production host reads the policy of the review in the destination
  commit, through git, so the Step is reviewed under the policy it did not write (docs/design/journal/210.md). Its target
  declares the policy skill secure-api, which the build rewrites too: the host gives the build the skill of the
  destination commit, as data, and records its hash (docs/design/journal/222.md). The producer's terminal replies
  are scripted. The real planning host writes both inputs; a new lease verifies them without another producer or
  model call before Plan consumes them.

  Scenario: Define, Plan, admit with a third-party target, Step and Deliver open an audited pull request offline
    Given an isolated Define plugin that returns delivery tickets
    When the operator creates a third-party fixture repository with a bare remote and an external target description
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    And the host delivers the step "delivery" to the bare remote and scripted forge client
    Then the third-party delivery succeeds without pushing main or a trial branch
    And the private completion proof binds the delivered commit to every reviewed acceptance criterion
    And the pass commit of the third-party Step holds the plan.md the operator approved and the spec.md of its bundle, byte for byte
    And the review of the third-party Step received the REVIEW.md of the destination commit, not the one its build wrote
    And the record of the third-party Step keeps the destination commit and the hash of that REVIEW.md
    And the build of the third-party Step received the skill of the destination commit, and its record keeps its hash
    And the scripted forge receives a pull request from "aos/delivery" to "main" titled "Step delivery"
    And the third-party pull request body presents the complete stranger dossier

  Scenario: packaged normal binds the displayed specimen proof in automatic admission; unsupported fast stops before planning
    When the operator preflights packaged delivery routes on a committed launcher fixture with real held evidence

  Scenario Outline: The passing Step is delivered under the <identity> identity its target requires
    Given an isolated Define plugin that returns delivery tickets
    When the operator creates a third-party fixture repository with a bare remote and an external target description
    And the target of the fixture requires the "<identity>" identity
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    And the host delivers the step "delivery" to the bare remote and scripted forge client
    Then the third-party delivery succeeds without pushing main or a trial branch
    And the private completion proof binds the delivered commit to every reviewed acceptance criterion
    And the scripted forge receives a pull request from "aos/delivery" to "main" titled "Step delivery"

    Examples:
      | identity |
      | operator |
      | App      |

  Scenario Outline: reject <how> of <artifact> before recording a private receipt or advancing the branch
    Given an isolated Define plugin that returns delivery tickets
    When the operator creates a third-party fixture repository with a bare remote and an external target description
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the fixture supplies "<how>" of "<artifact>" in the final tree
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    Then the pass is refused before the private receipt or the branch advance, as "<detail>"

    Examples:
      | how                             | artifact    | detail                          |
      | a different serialization       | record.json | n'a pas les octets publiés      |
      | a different serialization       | plan.md     | n'a pas les octets publiés      |
      | a different serialization       | spec.md     | n'a pas les octets publiés      |
      | a link to its published bytes   | plan.md     | n'est pas un fichier ordinaire  |
      | its published bytes, executable | spec.md     | n'est pas un fichier ordinaire  |

  Scenario Outline: A different Define route cannot supply a Plan to an otherwise valid delivery
    Given an isolated Define plugin that returns delivery tickets
    When the operator creates a third-party fixture repository with a bare remote and an external target description
    And the host invokes the Define reader over stdio
    Then planning rejects the unconfigured "<role>" before writing either input for delivery

    Examples:
      | role          |
      | Define author |
      | Define review |

  Scenario: The passing Step reaches a repository the operator does not own by one commit on their fork
    Given an isolated Define plugin that returns delivery tickets
    When the operator prepares the clone of a repository they do not own, whose host wrote its ledger, and a target that names their fork
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    And the operator publishes the reviewed step from the fork
    Then the fork receives one commit on the maintainer's, by the operator, that holds the reviewed change and nothing of the host
    And the repository of the maintainer received nothing but one pull request, whose text is the one of the operator
    And the delivery says which published commit answers to which reviewed one

  Scenario: A maintainer who has a folder named like one of ours: nothing is published, and nothing of theirs is lost
    Given an isolated Define plugin that returns delivery tickets
    When the operator prepares the clone of a repository they do not own, whose maintainer wrote its ledger, and a target that names their fork
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    And the operator publishes the reviewed step from the fork
    Then the publication is refused before any push as "le commit du mainteneur contient déjà un dossier reflection"

  Scenario: A branch of the fork that holds other work is refused, never moved
    Given an isolated Define plugin that returns delivery tickets
    When the operator prepares the clone of a repository they do not own, whose host wrote its ledger, and a target that names their fork
    And the host invokes the Define reader over stdio
    And the operator prepares, approves and materializes a reviewed Plan for the third-party fixture tree
    And the operator admits the materialized Plan for the third-party target
    And the host runs the admitted Step with scripted build, check and review sessions on the third-party worktree
    And the fork already holds other work under the branch of the step
    And the operator publishes the reviewed step from the fork
    Then the publication is refused before any push as "cette branche existe déjà sur le dépôt de tête avec un autre contenu"
