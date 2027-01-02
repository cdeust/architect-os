# The pictures, one question each

Each question is answered by a few cards read from top to bottom, drawn for a phone. Every view is generated from [`docs/diagrams/architecture/`](diagrams/architecture/) (`./aos -- npm run diagram:architecture`). A picture types no count and no model name: [`facts.json`](diagrams/architecture/facts.json) says where the code holds each one. What a sandbox profile, a workflow, the ruleset of `main` or the plugin's commands say is read from their files, and the gate refuses a picture that no longer says it ([journal §447](design/journal/447.md)). The first pictures to read are in the [README](../README.md), on [How it works](loop-in-detail.md) and on [the page of the first Plan](first-plan.md).

## Where does each station of the loop stand?

What is on `main`, what is decided and what is not shown to work yet.

![Where architect-os stands, in nine cards. Seven stations take a request to a merged commit and learn from it: intent and Spec, approve and admit, build, check and review, gate and deliver, review and merge, reflect. Then what the host and its sessions run inside, and the MCP platform. Each card says where it runs and what happens there, and draws one square per brick: green when it is on main with its scenarios, amber when it is a gap, a practice not shown to work yet, dashed when it is next on the roadmap, grey when it does not apply. Each gap is named with the title of its brick.](diagrams/overview.svg)

## How does a feature reach GitHub?

![E1: one feature, eleven commands. You ask and Spec writes; you read a Plan in plain words and approve it; the host admits the Step; isolated sessions build, test and review it; the host proves it again and opens a pull request you read. Each card says what stops it.](diagrams/explain/e2e-feature.svg)

[Each stage on GitHub, in words](loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github).

## Which process holds which credential, what crosses each boundary instead, and what can a session never see?

![E2: who holds which credential. On your machine, a session gets a token and a proxy holds your Claude login. Each sandbox profile, with what it reaches and the token it holds. On the MCP platform, one process reads the key. On GitHub, every job that receives the token of the owner's Claude plan, every job that holds the key of a GitHub App, and every job that proves its identity, each read from its workflow. Last, the shapes of keys the host refuses in a text.](diagrams/explain/credentials.svg)

The [owner mention](design/journal/248.md) splits proposal and publication. The model can only read the forge. A separate job checks the exact request, branch and head before writing.

## Once deliver opens a pull request, what runs on GitHub, from whose files, and what merges it?

![E3: the App opens the pull request, so that the owner can approve it; the jobs of the gate are those of main: some run your change with its own gate tools, play every scenario, break each changed line and give the verdicts of Linux and macOS, and the others follow the scripts of main alone; the Claude review follows the rules of main and reads the whole change in parts, one session for each, and approves only if every part is approved; the resolver posts aos-verdict, then merges the approved commit alone, on the signed gate, the review and the owner's approval; then the gate runs once more on the merge commit.](diagrams/explain/pr-to-main.svg)

## Which decisions of architect-os are proved rather than tested, who checks the proof, and what happens without it?

![E7: a proof covers every case where a test plays some. The programs of rattle, each with what it decides. A script holds no rule of its own: it looks the answer up in the table its program prints, and a case with no line is an error. On a pull request, main proves each program with its own script and tools, or finds the signed proof of the very same files. The job that proves them also weakens them on purpose to see them refused, and nothing merges without a receipt that names the proof.](diagrams/explain/proofs.svg)

**What the CI decides can be proved.** A decision of `rattle/` is a program proved in [Rattle](https://github.com/anthropics/rattle), and the scripts read the table that it prints. The gate proves the decisions of a pull request with the script and the tools of `main`, never with those of the pull request, or finds the signed proof of the very same files, and the resolver merges nothing without that proof, nor a head that would leave `main` with decisions nobody judged together ([how the gate requires it](infrastructure.md#the-receipt-of-the-gate), [journal §430](design/journal/430.md)).

## When a check fails or a review blocks, what does the host keep, how does the next pass start, and how does a lesson reach the passes after it?

![E4: a refused pass is kept and committed by the host; the next pass starts with the reasons in its brief and a new receipt; after the last relaunch it comes back to you; a session that can only read looks for the cause; the lesson joins the base of errors that later passes read; an error seen again needs a check.](diagrams/explain/refused-pass.svg)

## Which jobs does GitHub start by itself, what may each one do, and what waits for the owner?

![E6: every job GitHub starts on a schedule, with how often, read from its workflow. The bands compare how often the gate of main fails, and a session that can write nothing looks for the cause. The scan reads the code part by part: one session looks for flaws, another tries to prove them wrong. The watch turns red when a source we rely on has moved, and asks for a diagnosis first. A diagnosis of the bands, a new alert or a known flaw in a package the platform uses leaves one draft, and none is planned before the owner has sorted it.](diagrams/explain/scheduled.svg)

A scheduled Watch run can leave a draft for human triage. A failed job alone is never enough. It never opens a pull request. [How to check the run and triage the draft](design/anthropic-watch.md#portée-de-maintain-c-3).

A review reads what a pull request changes. The scan of the codebase reads the rest: each day it checks whether an area is due, one session of Claude looks for flaws in it, and a second one, which has not seen the reasoning of the first, tries to prove each of them wrong. What remains becomes a code scanning alert that only the maintainers can read, and new alerts leave one draft for the same triage. The first four scheduled scans failed; [that of 29 December 2026](https://github.com/cdeust/architect-os/actions/runs/52492774631) read every part that was due and published what it confirmed. The owner has not sorted its draft yet. [How to run it and answer an alert](infrastructure.md#which-commit-a-run-takes-its-files-from).

## What happens when a client calls a tool?

![E8: one call to the MCP platform. A client names a tool and shows its token to the gateway, the only way in. The gateway checks the tool, the token and the quota, then opens a task with its own token and its own limits. A sealed worker runs the agent, and only the broker holds the API key. A module asks for named operations, and only the data process opens the database. The client gets a result or a named refusal, and no line the gateway writes about it keeps the input or the answer.](diagrams/explain/gateway-call.svg)

This path is separate from the loop that builds a feature. [How to run a gateway on your machine](operating.md#run-a-local-mcp-gateway).

## Which of the playbook's practices does architect-os cover, and where are its gaps?

The standard we align to, in its own structure: the practices of Anthropic's AI-native SDLC playbook, one card each, entry points first. A card says what figure 3 of the playbook (p. 9) requires before its practice and what only helps it, then what our bricks give it: each word of coverage is computed from the brick files that cite the practice. Covered means built, on `main`, with its scenarios; what has not been seen on GitHub yet is under [What is not proven](technical-reference.md#what-is-not-proven).

![One card per practice of Anthropic's AI-native SDLC playbook, entry points first, then by how many required steps come before it, then Auto mode and Claude on call, which no dependency graph draws. Each card names the practices the playbook requires before it and those that only help it, with the number of their cards. It then says whether the practice is covered, with how many of its bricks are ready, partial or not applicable, draws a square per brick, counts them, and names each gap with the title of its brick.](diagrams/playbook.svg)
