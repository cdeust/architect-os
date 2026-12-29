Feature: The delivery command over in-memory ports (the six phases, each reason, the acts in order)
  The doubles record every call. The commit "h1" is ahead of "main" at "p0", and records the record of the step "step".
  The trial branch is "sentinel/gate-1a-step", the work branch "deliver/step"; the remote has no work branch yet.

  Background:
    Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"

  Rule: a delivery goes through the six phases for the one commit, and ends with a pull request to the destination

    Scenario: the whole delivery, with a gate that runs
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        publication
        rangement
        """
      And the delivery calls named "isClean, head, remoteHead, isAncestor, committedFile, committedEntries, changedPaths, verdict, gate" are:
        """
        isClean
        head
        committedFile h1 steps/step/record.json
        remoteHead deliver/step
        committedFile h1 steps/step/report.md
        committedEntries h1 steps/step
        changedPaths p0 h1
        verdict
        gate
        verdict
        committedEntries h1 docs/design/journal.md
        committedEntries p0 docs/design/journal.md
        remoteHead deliver/step
        """
      And the delivery calls named "verdict, gate, ci" are:
        """
        verdict
        gate
        verdict
        ci h1 gate sentinel/gate-1a-step
        """
      And the delivery calls named "admission, parents, pushAddresses, canonicalName" are:
        """
        admission step h4444444444444444444444444
        parents h1
        pushAddresses
        canonicalName
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """
      And the delivery log holds exactly the result
      And the delivery clock slept 0 seconds
      And the delivery forge holds 1 pull request, none a draft
      And the delivery pull request was asked from "deliver/step" to "main" with the title "Deliver the step step" and the body of the record

    Scenario: the destination is never pushed, whatever the run does
      When I deliver "step" until "end"
      And I deliver "step" until "end"
      Then the delivery calls named "push" are:
        """
        push h1 sentinel/gate-1a-step
        push h1 deliver/step
        push h1 sentinel/gate-1a-step
        """

    Scenario: the same delivery again: the work branch is not pushed again, and the pull request is found, not doubled
      When I deliver "step" until "end"
      And I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        fetch
        push h1 sentinel/gate-1a-step
        fetch
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"reused","published":[],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":false,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """
      And the delivery forge holds 1 pull request, none a draft

    Scenario: a run stopped after the push of the work branch opens the pull request when it is started again
      Given the forge of the delivery sequence refuses every new pull request
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "la forge a refusé la pull request"
      And the delivery forge holds 0 pull requests, none a draft
      Given the forge of the delivery sequence opens pull requests again
      When I deliver "step" until "end"
      Then the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"reused","published":[],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """
      And the delivery forge holds 1 pull request, none a draft

    Scenario: a later commit advances the branch but the existing PR can be resumed only with its current report
      When I deliver "step" until "end"
      Given the delivery commit "h2" follows "h1", records the record of the step, and is the one to deliver
      When I deliver "step" until "end"
      Then the delivery calls named "push, pullRequest" are:
        """
        push h1 sentinel/gate-1a-step
        push h1 deliver/step
        pullRequest deliver/step main h1
        push h2 sentinel/gate-1a-step
        push h2 deliver/step
        pullRequest deliver/step main h2
        """
      And the delivery stopped at the phase "publication" because "le corps de la pull request diffère du texte demandé"
      And the previous report is unchanged and no delivery receipt claims the new report
      When the author puts the current report on the existing delivery pull request
      And I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery forge holds 1 pull request, none a draft
      And the delivery receipt binds the current report on that same pull request

    Scenario: a verdict that already names the commit: the gate is not run again
      Given the delivery gate verdict already names "h1"
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery calls named "verdict, gate" are:
        """
        verdict
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"reused","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """
      And the delivery log holds exactly the result

    Scenario: a verdict that names another commit: the gate runs
      Given the delivery gate verdict already names "h0"
      When I deliver "step" until "end"
      Then the delivery calls named "verdict, gate" are:
        """
        verdict
        gate
        verdict
        """
      And the delivery outcome is "delivered"

    Scenario: until the CI: no push of the work branch, no pull request, the trial branch kept
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log ready
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        """
      And the delivery result is:
        """
        {"outcome":"ready","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"ran","published":[],"base":"p0"}
        """
      And the delivery log holds exactly the result
      And the delivery forge holds 0 pull requests, none a draft

    Scenario: until the CI, a CI that is red still stops the run
      Given the delivery CI answers "failed"
      When I deliver "step" until "ci"
      Then the delivery stopped at the phase "CI" because "CI rouge"

    Scenario: no append-only file to watch
      Given the delivery append-only files are ""
      When I deliver "step" until "end"
      Then the delivery calls named "committedFile" are:
        """
        committedFile h1 steps/step/record.json
        committedFile h1 steps/step/report.md
        """
      And the delivery outcome is "delivered"

  Rule: a precondition that fails ends the run before any act of the later phases, and logs nothing

    Scenario: a tree that holds a nested repository: asked first, and nothing else is asked of git
      Given the delivery tree holds a nested repository
      When I deliver "step" until "end"
      Then the delivery result is:
        """
        {"outcome":"stopped","phase":"préalables","reason":"dépôt imbriqué dans l'arbre"}
        """
      And the delivery acts are:
        """
        """
      And the delivery calls named "holdsNestedRepository, isClean, head, fetch, remoteHead" are:
        """
        holdsNestedRepository
        """
      And the delivery log holds no entry

    Scenario: a tree that is not clean
      Given the delivery tree is not clean
      When I deliver "step" until "end"
      Then the delivery result is:
        """
        {"outcome":"stopped","phase":"préalables","reason":"arbre non propre"}
        """
      And the delivery acts are:
        """
        """
      And the delivery phases reported are:
        """
        préalables
        """
      And the delivery calls named "isClean, head, remoteHead" are:
        """
        isClean
        """
      And the delivery log holds no entry

    Scenario: the destination is neither read nor compared with the commit
      Given the delivery remote branch "main" is absent
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery calls named "remoteHead, isAncestor" are:
        """
        remoteHead deliver/step
        remoteHead deliver/step
        """

    Scenario: a work branch that is not an ancestor of the commit
      Given the delivery remote branch "deliver/step" is at "x9"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la branche distante n'est pas un ancêtre du commit"
      And the delivery acts are:
        """
        fetch
        """
      And the delivery calls named "isAncestor, committedFile" are:
        """
        committedFile h1 steps/step/record.json
        isAncestor x9 h1
        """
      And the delivery log holds no entry

    Scenario: a work branch at an ancestor of the commit is pushed forward
      Given the delivery remote branch "deliver/step" is at "p0"
      When I deliver "step" until "end"
      Then the delivery calls named "isAncestor, push" are:
        """
        isAncestor p0 h1
        push h1 sentinel/gate-1a-step
        push h1 deliver/step
        """
      And the delivery outcome is "delivered"

    Scenario: a commit that records no record of the step
      Given the delivery commit records no record of the step
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "enregistrement d'étape absent"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario Outline: a record of the step that is refused: <case>
      Given the delivery commit records as the record of the step <record>
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "enregistrement d'étape refusé"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | case                        | record                                         |
        | not JSON                    | the text "not JSON"                            |
        | not UTF-8                   | the text "{bytes}"                             |
        | valid but for a byte        | one that its schema accepts but for a byte that is not UTF-8 |
        | JSON its schema refuses     | the text "{\"step\":\"step\"}"                 |
        | the record of another step  | the record of the step "other"                 |

    Scenario Outline: the report of the step, refused before any push: <case>
      Given the delivery commit holds as the report of the step <report>
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "<reason>"
      And the delivery acts are:
        """
        fetch
        """
      And the delivery log holds no entry

      Examples:
        | case                                  | report                                                  | reason                 |
        | absent                                | nothing                                                 | rapport d'étape absent |
        | a record that binds no report         | the report, beside a record that binds none             | rapport d'étape absent |
        | a byte changed                        | the report with its last byte changed                   | rapport d'étape refusé |
        | bytes that are not UTF-8 at the digest | bytes that are not UTF-8, at the digest the record binds | rapport d'étape refusé |

    Scenario: the body of the pull request opens with the report of the step, then its delivery part
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery pull request body opens with the report of the step, then its delivery part

    Scenario Outline: a name that is not a branch name: nothing is fetched
      When I deliver "<name>" until "end"
      Then the delivery stopped at the phase "préalables" because "nom de branche d'essai refusé"
      And the delivery acts are:
        """
        """
      And the delivery phases reported are:
        """
        préalables
        """
      And the delivery log holds no entry

      Examples:
        | name    |
        | --force |
        | Step    |

    Scenario: a trial branch that is the work branch
      Given the delivery setting "workPrefix" is the text "sentinel/gate-1a-"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "nom de branche d'essai refusé"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario Outline: a <branch> branch that would be the destination: the destination is never pushed
      Given the delivery setting "destination" is the text "<destination>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la destination n'accepte qu'une pull request"
      And the delivery acts are:
        """
        """
      And the delivery calls named "push" are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | branch | destination           |
        | trial  | sentinel/gate-1a-step |
        | work   | deliver/step          |

    Scenario Outline: a commit that is not a full lower-case hash stops the run before any act
      Given the delivery commit to deliver is "<hash>"
      When I deliver "step" until "end"
      Then the delivery result is:
        """
        {"outcome":"stopped","phase":"préalables","reason":"empreinte de commit invalide"}
        """
      And the delivery acts are:
        """
        """
      And the delivery phases reported are:
        """
        préalables
        """
      And the delivery calls named "remoteHead" are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | hash                                      |
        | 111111111111111111111111111111111111111   |
        | 11111111111111111111111111111111111111111 |
        | 111111111111111111111111111111111111111A  |
        | 111111111111111111111111111111111111111g  |
        | HEAD                                      |
        | refs/heads/main                           |
        |                                           |

  Rule: the trial branch

    Scenario: a push of the trial branch that is refused
      Given the delivery push to "sentinel/gate-1a-step" is refused
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "branche d'essai" because "push de la branche d'essai refusé"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        log stopped
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        """
      And the delivery result is:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"attempts":0,"polls":0},"published":[],"phase":"branche d'essai","reason":"push de la branche d'essai refusé"}
        """
      And the delivery log holds exactly the result

  Rule: the gate

    Scenario: the append-only file at the base is read from the destination the gate judged, not from a branch
      Given the delivery history holds "p1" as an ancestor of "h1"
      And the receipt of the delivery gate names the destination "p1"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery calls named "committedFile, committedEntries" are:
        """
        committedFile h1 steps/step/record.json
        committedFile h1 steps/step/report.md
        committedEntries h1 steps/step
        committedEntries h1 docs/design/journal.md
        committedEntries p1 docs/design/journal.md
        """

    Scenario Outline: an append-only file whose bytes at the base are the first bytes at the commit: <case>
      Given the delivery file "docs/design/journal.md" holds "<base>" at "p0"
      And the delivery file "docs/design/journal.md" holds "<commit>" at "h1"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"

      Examples:
        | case                      | base         | commit                 |
        | unchanged                 | a{lf}b{lf}   | a{lf}b{lf}             |
        | a line appended           | a{lf}b{lf}   | a{lf}b{lf}c{lf}        |
        | the last line completed   | a{lf}b       | a{lf}bc{lf}            |
        | a file new at the commit  | none         | a{lf}                  |

    Scenario Outline: an append-only file changed before its end is refused after the gate, nothing published: <case>
      Given the delivery file "docs/design/journal.md" holds "<base>" at "p0"
      And the delivery file "docs/design/journal.md" holds "<commit>" at "h1"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log stopped
        """
      And the delivery log holds exactly the result

      Examples:
        | case                                | base         | commit             |
        | a line inserted in the middle       | a{lf}c{lf}   | a{lf}b{lf}c{lf}    |
        | a line rewritten                    | a{lf}b{lf}   | a{lf}B{lf}         |
        | the trailing line break removed     | a{lf}b{lf}   | a{lf}b             |
        | a line removed at the end           | a{lf}b{lf}   | a{lf}              |
        | a line inserted first               | a{lf}        | z{lf}a{lf}         |
        | the file deleted                    | a{lf}        | none               |

    Scenario Outline: an append-only directory: every file at the base keeps its bytes first at the commit; <case>
      Given the delivery append-only files are "ev"
      And the delivery file "ev/a.json" holds "a" at "p0"
      And the delivery file "ev/x/b.json" holds "b" at "p0"
      And the delivery file "ev/a.json" holds "<a>" at "h1"
      And the delivery file "ev/x/b.json" holds "<b>" at "h1"
      And the delivery file "ev/c.json" holds "<c>" at "h1"
      When I deliver "step" until "end"
      Then the delivery <outcome>

      Examples:
        | case                    | a     | b    | c    | outcome                                                                                         |
        | unchanged               | a     | b    | none | outcome is "delivered"                                                                          |
        | a new file              | a     | b    | c    | outcome is "delivered"                                                                          |
        | a file appended         | a{lf} | b    | none | outcome is "delivered"                                                                          |
        | a file rewritten        | z     | b    | c    | stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin" |
        | a nested file rewritten | a     | B    | none | stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin" |
        | a file removed          | none  | b    | none | stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin" |
        | a nested file removed   | a     | none | c    | stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin" |

    Scenario Outline: a link in an append-only directory, or in its place, is refused: <case>
      Given the delivery append-only files are "ev"
      And the delivery file "ev/a.json" holds "a" at "p0"
      And the delivery file "ev/a.json" holds "a" at "h1"
      And the delivery commit "h1" records a link at "<link>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin"

      Examples:
        | case                      | link      |
        | in place of the directory | ev        |
        | in the directory          | ev/l.json |

    Scenario: a reused verdict gives the base of the append-only files too
      Given the delivery gate verdict already names "h1"
      And the delivery file "docs/design/journal.md" holds "a{lf}c{lf}" at "p0"
      And the delivery file "docs/design/journal.md" holds "a{lf}b{lf}c{lf}" at "h1"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin"
      And the delivery result is:
        """
        {"outcome":"stopped","phase":"porte","reason":"un fichier en ajout seul a changé ailleurs qu'à sa fin","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","hash":"h1","step":"step","trial":"sentinel/gate-1a-step","ci":{"attempts":0,"polls":0},"gate":"reused","published":[],"base":"p0"}
        """

    Scenario: the first append-only file changed: the second is not read
      Given the delivery append-only files are "a.md, b.md"
      And the delivery file "a.md" holds "x{lf}" at "p0"
      And the delivery file "a.md" holds "y{lf}" at "h1"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin"
      And the delivery calls named "committedFile" are:
        """
        committedFile h1 steps/step/record.json
        committedFile h1 steps/step/report.md
        committedFile p0 a.md
        committedFile h1 a.md
        """

    Scenario: the second append-only file changed
      Given the delivery append-only files are "a.md, b.md"
      And the delivery file "b.md" holds "x{lf}" at "p0"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "un fichier en ajout seul a changé ailleurs qu'à sa fin"
      And the delivery calls named "committedFile, committedEntries" are:
        """
        committedFile h1 steps/step/record.json
        committedFile h1 steps/step/report.md
        committedEntries h1 steps/step
        committedEntries h1 a.md
        committedEntries p0 a.md
        committedEntries h1 b.md
        committedEntries p0 b.md
        committedFile p0 b.md
        committedFile h1 b.md
        """

    Scenario Outline: a receipt of the gate that names no destination: stopped, <verdict>
      Given <given>
      And the receipt of the delivery gate names no destination
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "le verdict de la porte ne nomme pas de destination"
      And the delivery calls named "committedFile, push" are:
        """
        committedFile h1 steps/step/record.json
        committedFile h1 steps/step/report.md
        push h1 sentinel/gate-1a-step
        """
      And the delivery log holds exactly the result

      Examples:
        | verdict             | given                                         |
        | the gate played     | the delivery append-only files are "a.md"     |
        | the verdict reused  | the delivery gate verdict already names "h1"  |

    Scenario: a gate that is red
      Given the delivery gate exits 1 and then leaves the verdict "none"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "porte rouge"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log stopped
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        """
      And the delivery calls named "ci" are:
        """
        """
      And the delivery result is:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"attempts":0,"polls":0},"gate":"ran","published":[],"phase":"porte","reason":"porte rouge"}
        """
      And the delivery log holds exactly the result

    Scenario: a gate that is red and leaves a verdict naming the commit
      Given the delivery gate exits 1 and then leaves the verdict "h1"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "porte rouge"
      And the delivery calls named "verdict" are:
        """
        verdict
        """

    Scenario: a gate that exits 0 and leaves a verdict naming another commit
      Given the delivery gate exits 0 and then leaves the verdict "h0"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "le verdict de la porte ne nomme pas ce commit"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log stopped
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        """
      And the delivery calls named "ci" are:
        """
        """

    Scenario: a gate that exits 0 and leaves no verdict
      Given the delivery gate exits 0 and then leaves the verdict "none"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "le verdict de la porte ne nomme pas ce commit"

  Rule: the CI

    Scenario: a CI that failed on a step
      Given the delivery CI answers "failed"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "CI" because "CI rouge"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log stopped
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        """
      And the delivery result is:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"ran","published":[],"base":"p0","phase":"CI","reason":"CI rouge"}
        """
      And the delivery log holds exactly the result

    Scenario: a CI that is waiting twice then green: two sleeps, none before the first poll
      Given the delivery CI answers "waiting, waiting, green"
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        sleep 30
        sleep 30
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        publication
        rangement
        """
      And the delivery calls named "ci" are:
        """
        ci h1 gate sentinel/gate-1a-step
        ci h1 gate sentinel/gate-1a-step
        ci h1 gate sentinel/gate-1a-step
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":3},"gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """
      And the delivery clock slept 60 seconds

    Scenario: a CI with no run yet, then green
      Given the delivery CI answers "missing, green"
      When I deliver "step" until "end"
      Then the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":2},"gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """

    Scenario: a CI that takes hours: the delivery asks until the verdict, however many times
      Given the delivery CI answers "waiting" 500 times, then "green"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery clock slept 15000 seconds

    Scenario: a run the forge shows late: the delivery asks until it is there
      Given the delivery CI answers "missing" 50 times, then "green"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery clock slept 1500 seconds

    Scenario: a repeated observation of the rejected attempt does not spend another rerun
      Given the delivery Linux gate has a required producer
      And the delivery CI answers "admission-1, admission-1, accepted-2"
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        sleep 30
        sleep 30
        log ready
        """

    Scenario Outline: a rerun request remains pending through an incomplete forge timeline
      Given the delivery Linux gate has a required producer
      And the delivery CI follows "<timeline>" exactly across a rerun request
      When I deliver "step" until "ci"
      Then delivery is ready after 2 attempts and <polls> polls, with 1 rerun

      Examples:
        | timeline                                                        | polls |
        | admission-1, missing, accepted-2                                | 3     |
        | admission-unnumbered, admission-unnumbered, waiting, accepted-2 | 4     |

    Scenario: no runner twice then green: two reruns, each followed by a run still waiting
      Given the delivery CI answers "no-runner, no-runner, green"
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        sleep 30
        rerun 42
        sleep 30
        sleep 30
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        publication
        rangement
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":3,"polls":5},"gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"4bfb8fc879eb8b28ec204a2eae3bb02eed7762f74fbaed842af54b95007fc4a8"}}
        """

    Scenario: no machine forty times: the job is asked for again until it has one
      Given the delivery CI answers "no-runner" 40 times, then "green"
      When I deliver "step" until "ci"
      Then delivery is ready after 41 attempts and 81 polls, with 40 reruns

    Scenario: a request for a rerun that the forge does not answer is made again
      Given the delivery CI answers "no-runner" 4 times, then "green"
      And the forge of the delivery answers the next requests for a rerun "unanswered, unanswered, unanswered"
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        rerun 42
        sleep 30
        rerun 42
        sleep 30
        rerun 42
        sleep 30
        sleep 30
        log ready
        """

    Scenario: a refused rerun of a run that somebody else has just started again: the delivery follows that attempt
      Given the delivery CI answers "no-runner, waiting, green"
      And the forge of the delivery answers the next requests for a rerun "refused"
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        sleep 30
        log ready
        """

    Scenario: a rerun refused because somebody had started it, whose new attempt has no machine either: it is asked for again
      Given the delivery CI answers "no-runner-1, no-runner-2, green"
      And the forge of the delivery answers the next requests for a rerun "refused, unanswered"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery calls named "rerun" are:
        """
        rerun 42
        rerun 42
        """

    # expected because: GitHub starts a run again 50 times at most, and refuses a run of more than thirty days
    Scenario: a refused rerun of a run that stays as it is: stopped, with that reason
      Given the delivery CI answers "no-runner"
      And the forge of the delivery answers the next requests for a rerun "refused"
      When I deliver "step" until "ci"
      Then the delivery stopped at the phase "CI" because "la forge refuse de relancer la CI"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        log stopped
        """

    Scenario: jobs stopped without a missing machine, as when a person cancels the run: stopped at once, nothing asked again
      Given the delivery CI answers "stopped"
      When I deliver "step" until "ci"
      Then the delivery stopped at the phase "CI" because "CI arrêtée sans verdict"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        log stopped
        """

    Scenario: a trial branch that somebody removed before its run exists: stopped, with that reason
      Given the delivery CI answers "missing"
      And the trial branch leaves the commit after 2 polls
      When I deliver "step" until "ci"
      Then the delivery stopped at the phase "CI" because "une branche distante a bougé"
      And the delivery clock slept 60 seconds

    Scenario: a forge without an answer loses nothing, and each wait is said once
      Given the delivery CI answers "missing, missing, unanswered, unanswered, no-runner, unanswered, green"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery waits reported are:
        """
        aucun run pour le moment
        la forge n'a pas répondu
        GitHub n'a pas trouvé de machine, le job doit repartir
        la CI est en cours
        la forge n'a pas répondu
        """

    # expected because: journal 494, the token of the App ends after an hour, so the wait asks nothing of git by itself
    Scenario: while the run is missing, a forge that shows the trial at the commit is enough
      Given the delivery CI answers "missing" 500 times, then "green"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery calls named "fetch, refresh" are:
        """
        fetch
        """

    Scenario: a forge that shows the trial late and a remote without an answer lose nothing together
      Given the delivery CI answers "missing, waiting, green"
      And the forge of the delivery says once that the trial branch is at "nothing"
      And the remote of the delivery gives no answer to the fetches "2"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery waits reported are:
        """
        le dépôt distant n'a pas répondu
        aucun run pour le moment
        la CI est en cours
        """
      And the delivery calls named "fetch, tipOf, refresh" are:
        """
        fetch
        tipOf sentinel/gate-1a-step
        refresh
        refresh
        """

    Scenario Outline: a forge that <case> while the run is missing loses nothing, and the run decides
      Given the delivery CI answers "missing, missing, green"
      And the forge of the delivery says once that the trial branch is at "<tip>"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery waits reported are:
        """
        <waits>
        """

      Examples:
        | case                                | tip        | waits |
        | does not answer                     | unanswered | la forge n'a pas répondu\naucun run pour le moment |
        | does not show the trial branch yet  | nothing    | aucun run pour le moment |
        | still shows the trial branch behind | p0         | aucun run pour le moment |

    Scenario: a trial branch that moved while the remote gave no answer: stopped at the first answer
      Given the delivery CI answers "missing"
      And the trial branch leaves the commit after 1 polls
      And the remote of the delivery gives no answer to the fetches "2, 3, 4"
      When I deliver "step" until "ci"
      Then the delivery stopped at the phase "CI" because "une branche distante a bougé"
      And the delivery clock slept 120 seconds

    Scenario: a run that ended before one of its jobs shows its result is waited for, and said
      Given the delivery CI answers "waiting, ending, green"
      When I deliver "step" until "ci"
      Then the delivery outcome is "ready"
      And the delivery waits reported are:
        """
        la CI est en cours
        le run est fini, un de ses jobs n'a pas encore de résultat
        """

    Scenario: no runner, then a job that failed on a step
      Given the delivery CI answers "no-runner, failed"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "CI" because "CI rouge"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        rerun 42
        sleep 30
        sleep 30
        log stopped
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        porte
        CI
        """

    Scenario: the seconds between two polls are the ones of the file
      Given the delivery setting "pollSeconds" is 7
      And the delivery CI answers "waiting, green"
      When I deliver "step" until "end"
      Then the delivery clock slept 7 seconds

  Rule: the publication

    Scenario: a remote without an answer, before the trial and before the publication, is asked again until it answers
      Given the remote of the delivery gives no answer to the fetches "1, 2, 4"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery acts are:
        """
        fetch
        sleep 30
        fetch
        sleep 30
        fetch
        push h1 sentinel/gate-1a-step
        gate
        fetch
        sleep 30
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery waits reported are:
        """
        le dépôt distant n'a pas répondu
        le dépôt distant n'a pas répondu
        """

    Scenario: a work branch that appeared on the remote since the first fetch
      Given the delivery remote branch "deliver/step" moves to "p0" after the first fetch
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "une branche distante a bougé"
      And the delivery calls named "push, pullRequest" are:
        """
        push h1 sentinel/gate-1a-step
        """

    Scenario: a work branch found at the commit that was deleted since: nothing is pushed, no pull request
      Given the delivery remote branch "deliver/step" is at "h1"
      And the delivery remote branch "deliver/step" is deleted after the first fetch
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "une branche distante a bougé"
      And the delivery calls named "push, pullRequest" are:
        """
        push h1 sentinel/gate-1a-step
        """

    Scenario: a work branch found at the commit is not pushed again
      Given the delivery remote branch "deliver/step" is at "h1"
      When I deliver "step" until "end"
      Then the delivery calls named "push, pullRequest" are:
        """
        push h1 sentinel/gate-1a-step
        pullRequest deliver/step main h1
        """
      And the delivery outcome is "delivered"

    Scenario: a push of the work branch that is refused: no pull request, the trial branch kept
      Given the delivery push to "deliver/step" is refused
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "push refusé"
      And the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        fetch
        push h1 deliver/step
        log stopped
        """
      And the delivery result is:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"ran","published":[],"base":"p0","phase":"publication","reason":"push refusé"}
        """

    Scenario: a pull request the forge refuses: the trial branch kept, the work branch pushed
      Given the forge of the delivery sequence refuses every new pull request
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        gate
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        log stopped
        """
      And the delivery result is:
        """
        {"outcome":"stopped","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"ran","published":["deliver/step"],"base":"p0","phase":"publication","reason":"la forge a refusé la pull request"}
        """
      And the delivery log holds exactly the result

    Scenario: a draft pull request already open for the work branch is not taken, and nothing else is opened
      Given a draft pull request from "deliver/step" to "main" is open on the forge of the delivery sequence
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "une pull request en brouillon est ouverte pour cette tête"
      And the delivery forge holds only the draft pull request

    Scenario: the title of the pull request is the template of the file with the name
      Given the delivery setting "pullRequestTitle" is the text "Step ${name}, delivered"
      When I deliver "step" until "end"
      Then the delivery pull request was asked from "deliver/step" to "main" with the title "Step step, delivered" and the body of the record

    Scenario Outline: a title of <letters> characters is <written>: GitHub takes 256
      Given the delivery setting "pullRequestTitle" makes a title of <letters> characters
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the title of the delivery pull request has 256 characters and is <written>

      Examples:
        | letters | written |
        | 256     | whole   |
        | 257     | short   |

    Scenario: a head the forge shows late at the commit: the pull request is asked again, a poll apart, and opened
      Given the forge of the delivery sequence shows the head of the work branch at another commit for 2 reads
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery calls named "pullRequest, sleep" are:
        """
        pullRequest deliver/step main h1
        sleep 30
        pullRequest deliver/step main h1
        sleep 30
        pullRequest deliver/step main h1
        """
      And the delivery forge holds 1 pull request, none a draft

    Scenario: a head the forge shows at another commit for an hour, while git finds the delivered one
      Given the forge of the delivery sequence shows the head of the work branch at another commit for 120 reads
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery clock slept 3600 seconds

    Scenario: a remote without an answer while the forge shows a late head is asked again
      Given the forge of the delivery sequence shows the head of the work branch at another commit for 1 reads
      And the remote of the delivery gives no answer to the fetches "3"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery clock slept 60 seconds

    Scenario: a work branch somebody moved after the push: stopped, the trial branch kept
      Given the forge of the delivery sequence shows the head of the work branch at another commit for 1 reads
      And the delivery remote branch "deliver/step" moves to "p0" once the work branch is pushed
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "la tête de la branche de travail n'est pas le commit livré"
      And the delivery forge holds 0 pull requests, none a draft

    Scenario Outline: a refusal other than a late head is not asked again: <reason>
      Given <given>
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "<reason>"
      And the delivery calls named "pullRequest, sleep" are:
        """
        pullRequest deliver/step main h1
        """

      Examples:
        | given                                                                            | reason                                                    |
        | the forge of the delivery sequence refuses every new pull request                | la forge a refusé la pull request                         |
        | the forge of the delivery sequence answers that the destination holds the commit | la destination contient déjà le commit livré              |
        | a draft pull request from "deliver/step" to "main" is open on the forge of the delivery sequence | une pull request en brouillon est ouverte pour cette tête |

    Scenario: a description longer than the forge takes is delivered, and says where the commit holds the report
      Given the report of the step is 65536 characters long
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the body of the delivery pull request holds "The whole description is longer than GitHub takes. This commit holds each part of it:"

    Scenario: a body the forge takes, though its report is long, is delivered
      Given the report of the step is 60000 characters long
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"

  Rule: a requirement the target does not make is not played, and the entry says so

    Scenario: a target that declares no CI: no trial branch is pushed, the forge is asked for no run, and the gate still judges
      Given the delivery target declares no CI
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        gate
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        porte
        publication
        """
      And the delivery calls named "ci, rerun, delete, sleep" are:
        """
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","ci":"none declared","gate":"ran","published":["deliver/step"],"base":"p0","pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"e9e5ff3824d8dc477ee33ff714492c16ff7802c1613b0804aff222bded1fbbbe"}}
        """
      And the delivery log holds exactly the result
      And the delivery pull request was asked from "deliver/step" to "main" with the title "Deliver the step step" and the body of the record

    Scenario: a target that declares no gate: none is played, no append-only file is read, and the CI is still awaited
      Given the delivery target declares no gate, and no append-only file
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        push h1 sentinel/gate-1a-step
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        delete sentinel/gate-1a-step
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        branche d'essai
        CI
        publication
        rangement
        """
      And the delivery calls named "verdict, gate, committedEntries, ci" are:
        """
        committedEntries h1 steps/step
        ci h1 gate sentinel/gate-1a-step
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","trial":"sentinel/gate-1a-step","ci":{"run":42,"attempts":1,"polls":1},"gate":"none declared","published":["deliver/step"],"pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"1aa9770565e30937c591d5b05da50f5ab2cb9fab7759c8126871bc1c24e41ef9"}}
        """

    Scenario: a target that declares neither: the record alone is required, the work branch is pushed and the pull request opened
      Given the delivery target declares no CI
      And the delivery target declares no gate, and no append-only file
      When I deliver "step" until "end"
      Then the delivery acts are:
        """
        fetch
        fetch
        push h1 deliver/step
        pullRequest deliver/step main h1
        log delivered
        """
      And the delivery phases reported are:
        """
        préalables
        publication
        """
      And the delivery result is:
        """
        {"outcome":"delivered","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","ci":"none declared","gate":"none declared","published":["deliver/step"],"pullRequest":{"number":1,"url":"https://github.com/cdeust/architect-os/pull/1","created":true,"body":"76e5a853099848b15023db1e6b6eb2b5544aff62282f2230a6c76931a9344c0e"}}
        """
      And the delivery log holds exactly the result

    Scenario: until the CI, with neither declared: ready after the preconditions, and nothing is pushed
      Given the delivery target declares no CI
      And the delivery target declares no gate, and no append-only file
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        log ready
        """
      And the delivery result is:
        """
        {"outcome":"ready","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","ci":"none declared","gate":"none declared","published":[]}
        """

    Scenario: until the CI, with no CI but a gate: the gate judges, nothing is pushed
      Given the delivery target declares no CI
      When I deliver "step" until "ci"
      Then the delivery acts are:
        """
        fetch
        gate
        log ready
        """
      And the delivery result is:
        """
        {"outcome":"ready","hash":"h1","step":"step","target":{"repository":"cdeust/architect-os","destination":"main","admittedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","appliedSha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","requirementsChanged":false,"identity":"operator"},"checks":"none declared","ci":"none declared","gate":"ran","published":[],"base":"p0"}
        """

    Scenario: a red gate of a target without CI: stopped at the gate, and no branch was ever pushed
      Given the delivery target declares no CI
      And the delivery gate exits 1 and then leaves the verdict "none"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "porte" because "porte rouge"
      And the delivery acts are:
        """
        fetch
        gate
        log stopped
        """

  Rule: the checks of the step a target requires are in the record of the commit, and passed

    Scenario Outline: the target requires "<required>", the record holds "<recorded>": <outcome>
      Given the delivery target requires the checks "<required>" of the step
      And the record of the step holds the checks "<recorded>"
      When I deliver "step" until "end"
      Then the delivery outcome is "<outcome>"
      And the entry of the delivery says it required the checks "<required>" of the step
      And the delivery log holds exactly the result

      Examples:
        | required    | recorded                             | outcome   |
        | test        | test passed                          | delivered |
        | test        | build passed, test passed            | delivered |
        | test, build | build passed, test passed            | delivered |

    Scenario Outline: a required check that <fault> stops the delivery before any act
      Given the delivery target requires the step outcome "any"
      And the delivery target requires the checks "<required>" of the step
      And the record of the step holds the checks "<recorded>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "un contrôle exigé manque ou n'a pas passé"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | fault                                  | required    | recorded                     |
        | is not in the record                   | test        | build passed                 |
        | failed                                 | test        | test failed                  |
        | failed beside another that passed      | test, build | build passed, test failed    |
        | is missing beside another that passed  | test, build | test passed                  |
        | has only a namesake by prefix          | test        | test-unit passed             |

    Scenario: a target that requires no check of the step and allows any outcome delivers a refused pass
      Given the delivery target requires the step outcome "any"
      And the record of the step holds the checks "test failed"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"

  Rule: record outcome, pass-commit binding, admission receipt, remote address and forge canonical name

    Scenario: a refused pass stops before any push when the target requires outcome passed
      Given the record of the step has outcome "refused"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "l'étape n'a pas l'issue exigée"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: a pass that nobody judged stops before any push, even when the target allows any outcome
      Given the delivery target requires the step outcome "any"
      And the record of the step holds the checks "test unjudged"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "l'étape n'a pas l'issue exigée"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: a record that names no admission receipt stops before any push
      Given the record of the step names no admission receipt
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "l'enregistrement ne nomme pas de reçu d'admission"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: a missing admission receipt stops before any push
      Given the admission receipt is absent
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "reçu d'admission absent ou refusé"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario Outline: an admission receipt whose worktree does not match the record stops before any push: <case>
      Given the admission receipt names commit "<commit>" and tree "<tree>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "le reçu d'admission n'est pas celui de cet enregistrement"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | case            | commit | tree                                     |
        | another commit  | p1     | d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0 |
        | another tree    | p0     | e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0 |

    Scenario: a commit with no parent is not the pass commit of its record
      Given the delivery commit has no parent
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "l'enregistrement n'est pas celui de ce commit"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: a commit whose first parent is not record.tree.commit stops before any push
      Given the delivery commit parent is "p1"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "l'enregistrement n'est pas celui de ce commit"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario Outline: a target whose identity differs from the admission receipt stops before any push: <case>
      Given the admission receipt names target repository "<repository>" and destination "<destination>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la cible n'est pas celle du reçu d'admission"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | case                | repository          | destination |
        | another repository  | other/architect-os  | main        |
        | another destination | cdeust/architect-os | release     |

    Scenario: target bytes changed after admission while identity matches is recorded, not refused
      Given the applied target description has a different digest
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery entry records that requirements changed after admission

    Scenario Outline: accepted GitHub push address forms: <address>
      Given the delivery remote push addresses are "<address>"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"

      Examples:
        | address                                       |
        | https://github.com/cdeust/architect-os        |
        | https://github.com/cdeust/architect-os.git    |
        | git@github.com:cdeust/architect-os            |
        | git@github.com:cdeust/architect-os.git        |
        | ssh://git@github.com/cdeust/architect-os      |
        | ssh://git@github.com/cdeust/architect-os.git  |

    Scenario Outline: a remote push address that does not denote the target stops before any push: <case>
      Given the delivery remote push addresses are "<addresses>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "le distant ne désigne pas le dépôt de la cible"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | case                  | addresses                                                                         |
        | empty                 |                                                                                   |
        | another repository    | https://github.com/other/architect-os.git                                         |
        | wrong letter case     | https://github.com/Cdeust/architect-os.git                                        |
        | another host          | https://gitlab.com/cdeust/architect-os.git                                        |
        | local path            | /tmp/remote.git                                                                   |
        | embedded credentials  | https://user:token@github.com/cdeust/architect-os.git                             |
        | two addresses         | https://github.com/cdeust/architect-os.git, https://github.com/cdeust/architect-os.git |

    Scenario: a forge that reports another letter case for the repository stops before any push
      Given the forge reports canonical name "Cdeust/architect-os"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la forge ne connaît pas le dépôt de la cible sous ce nom"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: a forge that does not know the repository stops before any push
      Given the forge does not know the repository
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la forge ne connaît pas le dépôt de la cible sous ce nom"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

    Scenario: an admission receipt returned for another step stops before any push
      Given the admissions authority returns a receipt naming "other" for "step"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "reçu d'admission absent ou refusé"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

  Rule: the pull request body includes verified check commands and sorted step files from the commit

    Scenario: the delta names the actual paths from the admitted parent, not the contents or the plans
      Given the delivery file "src/z add.js" holds "added bytes" at "h1"
      And the delivery file "src/z%20add.js" holds "literal percent" at "h1"
      And the delivery file "src/file|@#`.js" holds "punctuation" at "h1"
      And the delivery commit "p1" records a link at "unrelated"
      And the delivery file "steps/step-next/scope.jsx" holds "neighbour" at "h1"
      And the delivery file "src/a.js" holds "earlier" at "p0"
      And the delivery file "src/a.js" holds "changed bytes" at "h1"
      And the delivery file "src/removed.js" holds "earlier" at "p0"
      And the delivery file "src/unchanged.js" holds "unchanged" at "p0"
      And the delivery file "src/unchanged.js" holds "unchanged" at "h1"
      And the delivery commit "h1" records a link at "links/to-source"
      And the delivery file "steps/step/brief.md" holds "TICKET-999" at "h1"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery pull request body holds:
        """
        Brief of this step: [`steps/step/brief.md`](https://github.com/cdeust/architect-os/blob/1111111111111111111111111111111111111111/steps/step/brief.md).

        ### Files changed by this pass outside `steps/step/`

        - `links/to-source`
        - `src/a.js`
        - `src/file%7C%40%23%60.js`
        - `src/removed.js`
        - `src/z%20add.js`
        - `src/z%2520add.js`
        - `steps/step-next/scope.jsx`
        """
      And the body of the delivery pull request does not hold "unchanged.js"
      And the body of the delivery pull request does not hold "unrelated"
      And the body of the delivery pull request holds "of that record and the change from its first parent."
      And the body of the delivery pull request does not hold "changed bytes"
      And the body of the delivery pull request does not hold "TICKET-999"
      And the body of the delivery pull request does not hold "Tickets recorded by this step"

    Scenario: the files under the step folder are listed in order, the report among them
      Given the commit holds the extra step files "steps/step/z.md, steps/step/brief.md"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery pull request body holds:
        """
        ### Files added under `steps/step/`

        - `steps/step/brief.md`
        - `steps/step/record.json`
        - `steps/step/report.md`
        - `steps/step/z.md`
        """

    Scenario: target bytes changed after admission are reported in the pull request body with both digests
      Given the applied target description has a different digest
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the delivery pull request body holds:
        """
        Requirements changed after admission: admitted target SHA-256 `0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef`, applied target SHA-256 `fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210`.
        """

    Scenario: a change of any number of files is delivered
      Given the delivery commit adds 5000 paths with spaces
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the body of the delivery pull request holds "- the files changed: the "

    Scenario: decoding the inert names recovers the exact Git paths, even for closing words
      Given the delivery file "src/fix.ts" holds "fix" at "h1"
      And the delivery file "docs/closed-issues.md" holds "closed" at "h1"
      And the delivery file "src/%66ix.ts" holds "literal percent" at "h1"
      And the delivery file "src/Resolve v2.ts" holds "capitalized" at "h1"
      And the delivery file "docs/été 2026.md" holds "dates" at "h1"
      And the delivery file "docs/unclosed.md" holds "ordinary substring" at "h1"
      When I deliver "step" until "end"
      Then the delivery outcome is "delivered"
      And the listed pass paths decode exactly to:
        """
        docs/closed-issues.md
        docs/unclosed.md
        docs/été 2026.md
        src/%66ix.ts
        src/Resolve v2.ts
        src/fix.ts
        """
      And the delivery pull request body holds:
        """
        - `docs/%63losed-issues.md`
        - `docs/unclosed.md`
        - `docs/%C3%A9t%C3%A9%202026.md`
        - `src/%2566ix.ts`
        - `src/%52esolve%20v2.ts`
        - `src/%66ix.ts`
        """

  Rule: the doubles

    Scenario: a journal of a scenario that made no call is empty
      Then the delivery journal is empty
