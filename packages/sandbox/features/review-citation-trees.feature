Feature: the host finds each line a review cites in the worktree the build left, or at the commit the build or the step started from

  A review reads the change the build left, which may remove a line: a review that speaks of it quotes it as it
  stood. The host looks each quoted line up in the worktree the build left, then at the commit the build started from,
  which the admission binds, and the report says where it found it. A line in no tree is refused by name, and the
  verdict with it (journal, §287). A quote is one line: a quote of two lines is on no line of any tree.
  A relaunched pass delivers what the refused passes before it changed: a line one of them removed is found at the commit
  the step started from, which their records name (step-next.feature; journal, §452).

  Rule: Step judges each quoted line against its trees and says where it found it

    Background:
      Given a step folder
      And the step folder holds a step.json with a build and "a review"
      And the build session writes the fixture "session.jsonl"

    Scenario: a finding that quotes a line the build removed is received, and the report says where the host found it
      Given the commit the build started from holds the file "src/gone.ts":
        """
        export const removed = true;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/gone.ts","line":1,"quote":"export const removed = true;","reason":"The removed export had no reader."}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the step read the cited lines at the commit of its fingerprint, and at no other
      And the published report holds the line "- a proposal, which never blocks, at this line of the commit the build started from, not in the worktree it left:"

    Scenario Outline: a commit git cannot list stops the step before any session is paid, with what git said: <case>
      What git wrote on its error output follows the name of the refusal, at most 512 characters of it, in one line of
      JSON whose every control and invisible character is escaped.

      Given git cannot list the commit the build started from, saying "<said>"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr refuses the starting commit with "<shown>"
      And the folder of the steps was not prepared
      And the sessions started were ""
      And the step published nothing

      Examples:
        | case                | said                         | shown                                |
        | its words           | fatal: not a tree object{lf} | fatal: not a tree object\\n          |
        | a terminal escape   | {esc}[31mred                 | \u001b[31mred                        |

    Scenario: what git said is cut at 512 characters
      Given git cannot list the commit the build started from, saying "{600 x}"
      When I run the step with the arguments "<folder>"
      Then the step exits with 2
      And the step stderr refuses the starting commit with "{512 x}"

    Scenario: a review whose verdict is refused cites no line, and what the review after it cites is still shown with its tree
      Given the step folder holds a step.json with a build and the reviews "alpha=claude-opus-5-5 beta=claude-sonnet-5-5"
      And the worktree of the step holds the file "src/same.ts":
        """
        export const same = 1;
        """
      And the review session 1 gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/none.ts","line":1,"quote":"x","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      And the review session 2 gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/same.ts","line":1,"quote":"export const same = 1;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the published report holds the line "- The host refused the verdict of the review `alpha`."
      And the published report shows "src/same.ts:1" under "- a proposal, which never blocks, at this line:"

    Scenario: a finding that quotes a line both trees hold is shown as found in the worktree
      Given the worktree of the step holds the file "src/same.ts":
        """
        export const same = 1;
        """
      And the commit the build started from holds the file "src/same.ts":
        """
        export const same = 1;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/same.ts","line":1,"quote":"export const same = 1;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published report shows "src/same.ts:1" under "- a proposal, which never blocks, at this line:"

    Scenario: two findings at the same line and text of two files, one changed by the build, each shown with its tree
      Given the worktree of the step holds the file "src/kept.ts":
        """
        export const same = 1;
        """
      And the commit the build started from holds the file "src/kept.ts":
        """
        export const same = 1;
        """
      And the worktree of the step holds the file "src/changed.ts":
        """
        export const other = 2;
        """
      And the commit the build started from holds the file "src/changed.ts":
        """
        export const same = 1;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/kept.ts","line":1,"quote":"export const same = 1;","reason":"r"},{"level":"proposal","file":"src/changed.ts","line":1,"quote":"export const same = 1;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 0
      And the published report shows "src/kept.ts:1" under "- a proposal, which never blocks, at this line:"
      And the published report shows "src/changed.ts:1" under "- a proposal, which never blocks, at this line of the commit the build started from, not in the worktree it left:"

    Scenario: a finding that quotes two lines is refused, though both lines stand in both trees
      Given the worktree of the step holds the file "src/two.ts":
        """
        export const one = 1;
        export const two = 2;
        """
      And the commit the build started from holds the file "src/two.ts":
        """
        export const one = 1;
        export const two = 2;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/two.ts","line":1,"quote":"export const one = 1;\nexport const two = 2;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.quality.verdict.json" is:
        """
        {
          "invalid": "constat 1 : REVIEW_CITATION_NOT_FOUND (citation absente de la ligne)"
        }
        """

    Scenario: a finding that quotes a file neither tree holds is refused by name
      Given the commit the build started from holds the file "src/gone.ts":
        """
        export const removed = true;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/never.ts","line":1,"quote":"export const removed = true;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.quality.verdict.json" is:
        """
        {
          "invalid": "constat 1 : REVIEW_CITATION_NOT_FOUND (fichier absent)"
        }
        """

    Scenario: a finding whose line the starting commit holds with another text is refused by the reason of the worktree
      Given the commit the build started from holds the file "src/gone.ts":
        """
        export const removed = false;
        """
      And the review session gives the structured verdict:
        """
        {"verdict":"accept","findings":[{"level":"proposal","file":"src/gone.ts","line":1,"quote":"export const removed = true;","reason":"r"}],"not_checked":[],"criteria":[],"claims":[]}
        """
      When I run the step with the arguments "<folder>"
      Then the step exits with 1
      And the step file "review.quality.verdict.json" is:
        """
        {
          "invalid": "constat 1 : REVIEW_CITATION_NOT_FOUND (fichier absent)"
        }
        """

    Scenario Outline: the host says in which tree it finds a quoted line: <case>
      Given the worktree holds "<built>", the starting commit of the pass "<base>" and that of the step "<origin>", at the line 1 of "src/a.ts"
      When the host looks for the line 1 of "src/a.ts" quoting "export const a = 1;"
      Then it finds it in <tree>

      Examples:
        | case                         | built               | base                | origin              | tree                            |
        | every tree holds it          | export const a = 1; | export const a = 1; | export const a = 1; | the worktree                    |
        | only the worktree holds it   | export const a = 1; | export const b = 2; | export const b = 2; | the worktree                    |
        | this pass removed it         | export const b = 2; | export const a = 1; | export const a = 1; | the starting commit of the pass |
        | the pass before it added it  | export const b = 2; | export const a = 1; | export const b = 2; | the starting commit of the pass |
        | an earlier pass removed it   | export const b = 2; | export const b = 2; | export const a = 1; | the starting commit of the step |
        | no tree holds it             | export const b = 2; | export const b = 2; | export const b = 2; | no tree                         |

  Rule: the commit is read from the object store, by its listing, never by a path given to git

    Scenario Outline: reading "<path>" at a commit the worktree then changed: <case>
      Given a repository whose commit holds "c.txt" with the text "first\nsecond\n", which the worktree then changes
      When the host reads "<path>" at that commit, with a bound of <bound> bytes
      Then <outcome>

      Examples:
        | case                                  | path         | bound | outcome                             |
        | the text the commit holds             | c.txt        | 100   | it reads the text "first\nsecond\n" |
        | a file at its bound                   | c.txt        | 13    | it reads the text "first\nsecond\n" |
        | a file past its bound                 | c.txt        | 12    | it reads nothing                    |
        | a file the commit does not hold       | d.txt        | 100   | it reads nothing                    |
        | a directory spelled as a path         | .            | 100   | it reads nothing                    |
        | a pathspec that would match the file  | :(glob)c.*   | 100   | it reads nothing                    |
        | a path of another spelling            | ./c.txt      | 100   | it reads nothing                    |

    Scenario: a file the commit holds in bytes that are not UTF-8 holds no line to quote
      Given a repository whose commit holds "c.txt" with the bytes "c328"
      When the host reads "c.txt" at that commit, with a bound of 100 bytes
      Then it reads nothing

    Scenario: a byte order mark the commit holds is kept, as the worktree reader keeps it
      Given a repository whose commit holds "c.txt" with the bytes "efbbbf780a"
      When the host reads "c.txt" at that commit, with a bound of 100 bytes
      Then it reads the text "{bom}x\n"

    Scenario Outline: a submodule the commit holds is no file to quote: "<path>"
      Given a repository whose commit holds "sub" as a submodule
      When the host reads "<path>" at that commit, with a bound of 100 bytes
      Then it reads nothing

      Examples:
        | path      |
        | sub       |
        | sub/a.txt |

    Scenario: a link the commit holds is no file to quote, though its target is
      Given a repository whose commit holds "l.txt" as a link to "a.txt"
      When the host reads "l.txt" at that commit, with a bound of 100 bytes
      Then it reads nothing

    Scenario: the real step dependencies read a file at a commit of the repository they run in, not on its disk
      Given a repository whose commit holds "c.txt" with the text "first\nsecond\n", which the worktree then changes
      When the real step dependencies of a process running in that repository read "c.txt" at that commit
      Then it reads the text "first\nsecond\n"
