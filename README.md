# Architect OS

**Let agents write the code. Keep the decisions, and the proof.**

An agent writes a change in minutes. A month later, who can say what was approved, and what was really checked? Architect OS asks for your approval before any code is written. Then it opens a pull request that shows what was built, how it was checked, and what is still not proved.

Three words to know. An **Intent** says what you want, and why. A **Spec** says what must be true once it is done. A **Plan** says which files change, and how each point is checked.

![Four steps, from a request to a merged change. 1, you say what you want; the example is a real request: once compiled, our code gets the project's folder wrong, fix it. 2, you approve three pages, the Intent, then the Spec, then the Plan; there is no code yet. 3, agents build, then review; the one that writes never judges. 4, GitHub checks it again, you approve last, and it is merged as pull request 458.](docs/diagrams/hero.svg)

_A real request on this repository, through its loop on GitHub, which only its owner can start for now. You start on your own machine._

## What you get

- **You decide first.** On your machine, no code is written before you approve the Plan in your terminal. In the loop on GitHub, the Intent and the Spec are approved first too.
- **No agent marks its own work.** Another session, which cannot change the code, reviews it.
- **Your model credential stays out of reach.** The agent that writes your code runs in a sandbox and never holds it.
- **A pull request that shows its proof.** Criterion by criterion, it says why the change does what you approved.

## See it for real

On 30 December 2026, one request went all the way to `main`: [Intent #454](https://github.com/cdeust/architect-os/pull/454) → [Spec #455](https://github.com/cdeust/architect-os/pull/455) → [Plan #457](https://github.com/cdeust/architect-os/pull/457) → [merged #458](https://github.com/cdeust/architect-os/pull/458). The first build was accepted, and 7 criteria out of 7 were judged met, two of them by reading the code, not by running it.

This is one complete run so far: a small change, on our own repository, with Claude. [How far the other runs went](docs/loop-in-detail.md#how-far-real-runs-have-gone).

## Try it in three commands

See a Plan on your machine. No account, no API key. You need macOS, Linux or WSL2, the exact Node named in `.nvmrc`, and more than **32 GiB free**: [what to prepare, and what you will see](docs/first-plan.md).

```sh
git clone https://github.com/cdeust/architect-os.git && cd architect-os
sh scripts/install-workstation
ARCHITECT_OS_RUNTIME_ROOT="$(cd "$HOME/.architect-os-runtime" && pwd -P)" \
  ./aos -- npm run --silent plan -- summary docs/examples/first-plan/define.json \
  docs/examples/first-plan/proposal.json docs/examples/first-plan/policy.json
```

## Choose your path

- **Claude Code:** [install the plugin](docs/install-claude-code.md), ask for a feature in plain words, and approve its Plan in your terminal.
- **Codex:** [install the companion](docs/install-codex.md) and prepare an Intent with it. [Local OpenAI delivery](docs/grounded-delivery.md#openai-subscription) uses a prebuilt Linux ARM64 image on a Mac with Apple silicon or rootless Docker on Linux x64. The operator reviews the Intent, Spec and Plan in separate GitHub pull requests. After Build and independent Review pass, the host checks the evidence and opens the draft pull request for the fourth review. The [Mac run](docs/design/journal/525.md) used a locally built image. Each installation needs its own qualification. Claude continues to use SRT.
- **GitHub:** the path of the run above. For now, only the owner of this repository can start it: [how each stage goes](docs/loop-in-detail.md#from-an-intent-to-a-spec-pull-request-on-github).

Two of its parts also work alone: [Codebase](https://github.com/cdeust/ai-architect-mcp-codebase) reads the code before the Spec is written, and [Spec](https://github.com/cdeust/ai-architect-mcp-spec) writes and checks the Spec and the Plan.

[How it works](docs/loop-in-detail.md) · [Catalogue](docs/catalogue.md) · [What is not proven](docs/technical-reference.md#what-is-not-proven) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)

Not affiliated with or endorsed by Anthropic.
