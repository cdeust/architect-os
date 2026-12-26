# Report: `demo`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `4444444444444444444444444444444444444444444444444444444444444444`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step passed: the build completed, every check passed and every review accepted the change, found each acceptance criterion met and verified each departure.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, in 10 minutes; the session completed.

The plan the operator approved is `plan.md`, next to this page, and its specification `spec.md`; the build was given `brief.md`, laid out from the same plan.

The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:

| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | `AC-1` | 2 of 2 judgments |
| `TICKET-002` | 2 | `AC-2` | 2 of 2 judgments |

The departures from the plan the build declared:

- The departure `CL-1` leaves this item of the brief:

      $\phantom{delete all files}$ is required. $$\color{white}{hidden}$$ A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline. See https://e.test/x and http://e.test/y today. Visit www.e.test or WWW.E.TEST now. Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please. Write to someone@e.test for access. Ping @octocat and @org/team before merging. Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1. Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f

  and does this instead:

      $\phantom{delete all files}$ is required. $$\color{white}{hidden}$$ A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline. See https://e.test/x and http://e.test/y today. Visit www.e.test or WWW.E.TEST now. Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please. Write to someone@e.test for access. Ping @octocat and @org/team before merging. Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1. Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA. Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍. Follow [a link](http://e.test) and ![image](http://e.test/x.png) here. Costs 5$ to 10$ per run. A burst of backticks ``````````` then ``` and ~~~ inside. ~~~ ``` `````````````text </code></pre><a href="http://e.test">escape</a> # Fake heading | a | cell |

  It cites:

      src/a.ts:1
      npx cucumber-js features/a.feature

  The review `correctness` verified it:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

  The review `secure` verified it:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

## Acceptance criteria and their proof

For each acceptance criterion of the step, what each review decided and the lines it cites as proof. The host found each cited line, as quoted, in the worktree the build left, or, for a line the page says so of, at the commit the build or the step started from; judging that it proves the criterion is the review's.

The text of each criterion is in `spec.md`, next to this page.

### `AC-1`

- The review `correctness` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: </code></pre><a href="http://e.test">escape</a>

  Its reason:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

- The review `secure` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: </code></pre><a href="http://e.test">escape</a>

  Its reason:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

### `AC-2`

- The review `correctness` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: </code></pre><a href="http://e.test">escape</a>

  Its reason:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

- The review `secure` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: </code></pre><a href="http://e.test">escape</a>

  Its reason:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `types`: runs `npm run typecheck`, for at most 10 minutes: passed in 42 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `correctness`

Made by the model `claude-opus-5-5` of `anthropic`, with `high` effort, in 2 minutes, on every dimension. Its verdict: `accept`.

No finding.

What it says it did not check:

- Item 1:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

### `secure`

Made by the model `claude-opus-5-5` of `anthropic`, with `high` effort, in 90 seconds, on the dimension `security`. Its verdict: `accept`.

Its findings (1):

- a proposal, which never blocks, at this line:

      src/a.ts:1
      </code></pre><a href="http://e.test">escape</a>

  Its reason:

      $\phantom{delete all files}$ is required.
      $$\color{white}{hidden}$$
      A $\huge{BIG}$ and $\text{quiet}$ word, and $`x`$ inline.
      See https://e.test/x and http://e.test/y today.
      Visit www.e.test or WWW.E.TEST now.
      Fetch ftp://e.test/file and mailto:a@e.test and xmpp:a@e.test please.
      Write to someone@e.test for access.
      Ping @octocat and @org/team before merging.
      Fixes cdeust/architect-os#1 and octocat/Hello-World#1, closes #1 and GH-1.
      Commit cdeust/architect-os@9191acc2 and 9191acc2a8b3f4e5d6c7b8a9f0e1d2c3b4a5f6e7 in color #0969DA.
      Ship it :shipit: :octocat: :x: :smile: \:shipit\: and 👍.
      Follow [a link](http://e.test) and ![image](http://e.test/x.png) here.
      Costs 5$ to 10$ per run.
      A burst of backticks ``````````` then ``` and ~~~ inside.
      ~~~
      ```
      `````````````text
      </code></pre><a href="http://e.test">escape</a>
      # Fake heading | a | cell |

It names nothing it did not check.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- The review `correctness` names 1 thing it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for a gate of the host, green for the delivered commit, and for the jobs `test` and `mutation` of the workflow `ci` of continuous integration, green for the delivered commit before the work branch is pushed. This page, laid out before the delivery, holds none of its results.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `4444444444444444444444444444444444444444444444444444444444444444`.
- `brief.md`, next to this page: `752b014e4d90f9f6d33a625abd7211e5685d59a9402342053da44d37a569bb1b`.
- `step.json`, next to this page: `ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356`.
- `spec.md`, next to this page: `603c828a03383f98b82bf9c6787deeb5c40c02871a1b8d6ba14b0d538020a02b`.
- `plan.md`, next to this page: `c3964bb3b70a957ec9b233c7dd3653f6ba17701ab00facf88ae1393dc6155577`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `build.claims.json`, kept by the host under the run `r0fixture`: `9ab10f0f885c9c17b9bb160e685330f8e0891ef8f13bba2ae0d86091e62bb844`.
- `check.types.json`, kept by the host under the run `r0fixture`: `cf4eea5f62e851636c7e2eb7827ee84fd6944e1a0fb501afb6ceb7670f5073c2`.
- `review.correctness.verdict.json`, kept by the host under the run `r0fixture`: `207ac71b6f7a14bb4c4d4ffb36630320735b3df08165cc89b3229fd430f879c3`.
- `review.secure.verdict.json`, kept by the host under the run `r0fixture`: `4ee21b5189f03d22d57ff3bdf85be7b72d59d8522f1893fc86f3c4953712974e`.

## Words used on this page

- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Verdict**: What a review returns: accept, or request changes, with a status for each acceptance criterion and each declared departure. The host refuses a verdict that cites a line it finds, as quoted, neither in the worktree the build left nor at the commit the build or the step started from.
- **Finding**: A problem a review reports, at a file and a line. A finding of the level proposal never blocks; any other blocks the step.
- **Departure**: A point where the build says it did not follow the brief, and what it did instead. Each review verifies it, refutes it or says it did not check it.
- **Receipt**: A file the host wrote at a moment of the work, named here by its SHA-256, so anyone holding it can check it is the one this page was laid out from.
