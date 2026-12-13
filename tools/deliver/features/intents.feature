Feature: a delivery records a durable intent before each effect, and the next one resumes or refuses what an interrupted one left (docs/design/journal/214.md)
  The delivery writes four times on the remote and the forge: the push of the trial branch, the push of the work
  branch, the pull request, the deletion of the trial branch. Before each, it records in its log what it is about to
  do, bound to the step, the commit, the sealed admission receipt and the target applied; a log that cannot record it
  means the effect is not attempted. The entry of a run closes the intents of its step. Intents left open are those of
  an interrupted delivery: the next one reads them before any effect and, from where the remote has each branch,
  resumes, supersedes or refuses. The contract of the log on its two adapters is in ports.feature (rule DeliveryLog).

  Rule: what an interrupted delivery left is resumed, superseded or refused, from the remote alone

    Scenario: a log with no open intent: nothing is resumed
      Then a delivery of the commit "c2" under the receipt "r2" is resumed 0, superseded 0

    Scenario Outline: one open intent to <effect> of the commit <commit> under <receipt>, the branch <remote>: <decision>
      Given an open intent to <effect> of the commit "<commit>" under the receipt "<receipt>"
      And the remote of the intents has the branch "x" at "<remote>"
      Then a delivery of the commit "c2" under the receipt "r2" is <decision>

      Examples:
        | effect                   | commit | receipt | remote | decision                 |
        | push of x                | c2     | r2      | c2     | resumed 1, superseded 0  |
        | push of x                | c2     | r2      | c9     | resumed 1, superseded 0  |
        | open a pull request of x | c2     | r2      | c2     | resumed 1, superseded 0  |
        | delete of x              | c2     | r2      | c2     | resumed 1, superseded 0  |
        | push of x                | c2     | r1      | c2     | resumed 0, superseded 1  |
        | push of x                | c1     | r2      | c9     | resumed 0, superseded 1  |
        | push of x                | c1     | r2      | c1     | refused                  |
        | open a pull request of x | c1     | r2      | c1     | refused                  |
        | open a pull request of x | c1     | r2      | c9     | resumed 0, superseded 1  |
        | delete of x              | c1     | r2      | c1     | refused                  |
        | delete of x              | c1     | r2      | c9     | resumed 0, superseded 1  |
        | push of y                | c1     | r2      | c1     | resumed 0, superseded 1  |

    Scenario Outline: an intent of another commit whose branch is still where it put it is superseded when this commit extends it: <effect>
      Given an open intent to <effect> of the commit "c1" under the receipt "r1"
      And the remote of the intents has the branch "x" at "c1"
      And the commit delivered extends the commit "c1"
      Then a delivery of the commit "c2" under the receipt "r2" is resumed 0, superseded 1

      Examples:
        | effect                   |
        | push of x                |
        | open a pull request of x |
        | delete of x              |

    Scenario: intents of this commit and of another are counted apart
      Given an open intent to push of x of the commit "c2" under the receipt "r2"
      And an open intent to push of y of the commit "c1" under the receipt "r1"
      And an open intent to open a pull request of x of the commit "c2" under the receipt "r2"
      And an open intent to delete of y of the commit "c1" under the receipt "r1"
      And the remote of the intents has the branch "x" at "c2"
      Then a delivery of the commit "c2" under the receipt "r2" is resumed 2, superseded 2

    Scenario Outline: an intent of this commit and receipt under the target <intents>, the delivery under <applied>: <decision>
      Given the open intents were made under the target "<intents>", and the delivery applies the target "<applied>"
      And an open intent to <effect> of the commit "c2" under the receipt "r2"
      And an open intent to push of y of the commit "c1" under the receipt "r1"
      Then a delivery of the commit "c2" under the receipt "r2" is <decision>

      Examples:
        | intents | applied | effect                   | decision                |
        | t1      | t1      | push of x                | resumed 1, superseded 1 |
        | t1      | t2      | push of x                | refused for its target  |
        | t1      | t2      | open a pull request of x | refused for its target  |
        | t1      | t2      | delete of x              | refused for its target  |

    Scenario Outline: an effect left open by several interrupted runs is counted once: <case>
      Given an open intent to push of x of the commit "<a>" under the receipt "<ra>"
      And an open intent to push of x of the commit "<b>" under the receipt "<rb>"
      Then a delivery of the commit "c2" under the receipt "r2" is <decision>

      Examples:
        | case                                                 | a  | ra | b  | rb | decision                |
        | the same effect of this commit, twice                | c2 | r2 | c2 | r2 | resumed 1, superseded 0 |
        | the same effect of another commit, twice             | c1 | r1 | c1 | r1 | resumed 0, superseded 1 |
        | the same effect of two other commits                 | c1 | r1 | c3 | r1 | resumed 0, superseded 2 |
        | the same effect of another commit under two receipts | c1 | r1 | c1 | r3 | resumed 0, superseded 2 |

    Scenario Outline: one intent that holds a branch back refuses the delivery, wherever it is among the others (<place>)
      Given an open intent to <first> of the commit "<first commit>" under the receipt "r"
      And an open intent to <second> of the commit "<second commit>" under the receipt "r"
      And the remote of the intents has the branch "x" at "c2"
      And the remote of the intents has the branch "y" at "c1"
      Then a delivery of the commit "c2" under the receipt "r" is refused

      Examples:
        | place | first     | first commit | second    | second commit |
        | first | push of y | c1           | push of x | c2            |
        | last  | push of x | c2           | push of y | c1            |

  Rule: each effect follows the record of its intent, bound to the delivery

    Scenario: the whole delivery: an intent, then its effect, four times, then the entry
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      When I deliver "step" until "end"
      Then the delivery calls named "intend, push, pullRequest, delete, log" are:
        """
        intend push sentinel/gate-1a-step
        push h1 sentinel/gate-1a-step
        intend push deliver/step
        push h1 deliver/step
        intend pull request deliver/step
        pullRequest deliver/step main h1
        intend delete sentinel/gate-1a-step
        delete sentinel/gate-1a-step
        log delivered
        """
      And every intent the delivery recorded is bound to the step "step", the commit "h1", the admission receipt of its record and the target applied
      And the intent of the pull request names the head "deliver/step", the base "main" and the SHA-256 of the body it was asked with
      And the delivery log holds 0 open intents for the step "step"
      And the delivery entry says it resumed 0 intents and superseded 0

    Scenario: a delivery that stops before publication recorded the one intent of the one effect it had, and its entry closes it
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      When I deliver "step" until "ci"
      Then the delivery calls named "intend, push, pullRequest, delete, log" are:
        """
        intend push sentinel/gate-1a-step
        push h1 sentinel/gate-1a-step
        log ready
        """
      And the delivery log holds 0 open intents for the step "step"

    Scenario: a work branch already at the commit is not pushed, and no intent to push it is recorded
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery remote branch "deliver/step" is at "h1"
      When I deliver "step" until "end"
      Then the delivery calls named "intend" are:
        """
        intend push sentinel/gate-1a-step
        intend pull request deliver/step
        intend delete sentinel/gate-1a-step
        """

    Scenario: a pull request asked again while the forge shows its head elsewhere is one intent, recorded once
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the forge of the delivery sequence shows the head of the work branch at another commit for 2 reads
      When I deliver "step" until "end"
      Then the delivery calls named "intend, pullRequest" are:
        """
        intend push sentinel/gate-1a-step
        intend push deliver/step
        intend pull request deliver/step
        pullRequest deliver/step main h1
        pullRequest deliver/step main h1
        pullRequest deliver/step main h1
        intend delete sentinel/gate-1a-step
        """

    Scenario: a log that cannot record the intent: the first effect is not attempted, and nothing follows
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery log cannot record an intent
      When I deliver "step" until "end", and the run ends on the error "the intent could not be recorded"
      Then the delivery calls named "intend, push, pullRequest, delete, log" are:
        """
        intend push sentinel/gate-1a-step
        """
      And the delivery remote holds no branch "sentinel/gate-1a-step"
      And the delivery remote holds no branch "deliver/step"

  Rule: a delivery interrupted at any boundary is resumed by the next one, with one pull request and no branch left

    Scenario Outline: the <act> of <branch> interrupted <when> it changes the remote, then the same delivery again
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the <act> of the delivery remote branch "<branch>" is interrupted <when> it changes the remote
      When I deliver "step" until "end", and the run ends on the error "interrupted"
      Then the delivery log holds 0 entries
      And the delivery log holds <open> open intents for the step "step"
      And the interrupted delivery left the remote branch "<branch>" at "<left>"
      When I deliver "step" until "end"
      Then the delivery entry says it resumed <open> intents and superseded 0
      And the delivery log holds 1 entry
      And the delivery log holds 0 open intents for the step "step"
      And the delivery forge holds 1 pull request, none a draft
      And the delivery remote holds the branch "deliver/step" at "h1"
      And the delivery remote holds no branch "sentinel/gate-1a-step"

      Examples:
        | act      | branch                | when   | open | left    |
        | push     | sentinel/gate-1a-step | before | 1    | nowhere |
        | push     | sentinel/gate-1a-step | after  | 1    | h1      |
        | push     | deliver/step          | before | 2    | nowhere |
        | push     | deliver/step          | after  | 2    | h1      |
        | deletion | sentinel/gate-1a-step | before | 4    | h1      |
        | deletion | sentinel/gate-1a-step | after  | 4    | nowhere |

    Scenario Outline: the request for the pull request interrupted <when> the forge opens it, then the same delivery again: one pull request
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the request for the delivery pull request is interrupted <when> the forge opens it
      When I deliver "step" until "end", and the run ends on the error "interrupted"
      Then the delivery log holds 0 entries
      And the delivery log holds 3 open intents for the step "step"
      And the delivery forge holds <left> pull requests, none a draft
      When I deliver "step" until "end"
      Then the delivery entry says it resumed 3 intents and superseded 0
      And the delivery log holds 0 open intents for the step "step"
      And the delivery forge holds 1 pull request, none a draft
      And the delivery remote holds no branch "sentinel/gate-1a-step"

      Examples:
        | when   | left |
        | before | 0    |
        | after  | 1    |

    Scenario: the same delivery interrupted twice at the same push, then made: the entry counts that effect once
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the push of the delivery remote branch "deliver/step" is interrupted before it changes the remote
      When I deliver "step" until "end", and the run ends on the error "interrupted"
      And the push of the delivery remote branch "deliver/step" is interrupted before it changes the remote
      And I deliver "step" until "end", and the run ends on the error "interrupted"
      Then the delivery log holds 4 open intents for the step "step"
      When I deliver "step" until "end"
      Then the delivery entry says it resumed 2 intents and superseded 0
      And the delivery log holds 0 open intents for the step "step"
      And the delivery forge holds 1 pull request, none a draft

  Rule: an open pull request of the work branch is taken up only when the forge answers for the account that opened it

    Scenario: a pull request of the work branch opened by another account: stopped at publication, and its body is not the delivery's
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery remote branch "deliver/step" is at "h1"
      And the account "someone" opened a pull request from "deliver/step" to "main"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "une pull request de cette tête est ouverte par un autre compte"
      And the delivery log holds 0 open intents for the step "step"

    Scenario: an open pull request while the forge does not say whom it answers for: stopped at publication
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery remote branch "deliver/step" is at "h1"
      And the account "cdeust" opened a pull request from "deliver/step" to "main"
      And the forge of the delivery does not say whom it answers for
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "publication" because "une pull request de cette tête est ouverte par un autre compte"

    Scenario: a pull request the delivery opened itself, then interrupted, is taken up: the forge is asked whom it answers for
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the request for the delivery pull request is interrupted after the forge opens it
      When I deliver "step" until "end", and the run ends on the error "interrupted"
      And I deliver "step" until "end"
      Then the delivery entry says it resumed 3 intents and superseded 0
      And the delivery calls named "pullRequest, identity" are:
        """
        pullRequest deliver/step main h1
        pullRequest deliver/step main h1
        identity
        """
      And the delivery forge holds 1 pull request, none a draft

  Rule: what an interrupted delivery of another commit left is superseded, or refuses the delivery by name before any effect

    Scenario: a trial branch left at a commit this one does not extend: refused before any effect, the intent stays open
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And an interrupted delivery of the step "step", at the commit "h7", left the intent to push the branch "sentinel/gate-1a-step"
      And the delivery remote branch "sentinel/gate-1a-step" is at "h7"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "une livraison interrompue de ce nom a laissé une branche à un commit que celui-ci ne prolonge pas"
      And the delivery calls named "push, pullRequest, delete, log" are:
        """
        """
      And the delivery log holds 1 open intent for the step "step"
      And the delivery remote holds the branch "sentinel/gate-1a-step" at "h7"

    Scenario: the same commit delivered again under another target applied than the interrupted run's: refused by name before any effect
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the request for the delivery pull request is interrupted after the forge opens it
      When I deliver "step" until "end", and the run ends on the error "interrupted"
      And the applied target description has a different digest
      And I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "une livraison interrompue de ce commit visait une autre cible"
      And the delivery log holds 3 open intents for the step "step"
      And the delivery log holds 0 entries
      And the delivery forge holds 1 pull request, none a draft

    Scenario: the way out by the remote: once the branch left is removed there, the delivery is made, and its entry closes the old intent
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And an interrupted delivery of the step "step", at the commit "h7", left the intent to push the branch "sentinel/gate-1a-step"
      When I deliver "step" until "end"
      Then the delivery entry says it resumed 0 intents and superseded 1
      And the delivery log holds 0 open intents for the step "step"
      And the delivery forge holds 1 pull request, none a draft

    Scenario: a branch left at a commit this one extends is advanced by the delivery, not refused
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And an interrupted delivery of the step "step", at the commit "p0", left the intent to push the branch "sentinel/gate-1a-step"
      And the delivery remote branch "sentinel/gate-1a-step" is at "p0"
      When I deliver "step" until "end"
      Then the delivery entry says it resumed 0 intents and superseded 1
      And the delivery forge holds 1 pull request, none a draft
      And the delivery remote holds no branch "sentinel/gate-1a-step"

    Scenario: an intent of another step is not this delivery's: it is neither resumed nor closed
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And an interrupted delivery of the step "other", at the commit "h7", left the intent to push the branch "sentinel/gate-1a-step"
      And the delivery remote branch "sentinel/gate-1a-step" is at "p0"
      When I deliver "step" until "end"
      Then the delivery entry says it resumed 0 intents and superseded 0
      And the delivery log holds 1 open intent for the step "other"

    Scenario: a refusal of the preconditions that comes first leaves the log unread and unwritten
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And an interrupted delivery of the step "step", at the commit "h7", left the intent to push the branch "sentinel/gate-1a-step"
      And the delivery tree is not clean
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "arbre non propre"
      And the delivery log holds 1 open intent for the step "step"
      And the delivery log holds 0 entries
