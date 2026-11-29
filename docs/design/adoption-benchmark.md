# Benchmark: reduce the time to a first useful result

Snapshot: 29 November 2026. GitHub's repository search sorted by stars is a way to find examples, not proof that a README caused adoption. The top results included curated lists and courses; the useful comparisons below ship an installable developer tool.

| Project | GitHub stars at review | What to borrow |
| --- | ---: | --- |
| [OpenClaw](https://github.com/openclaw/openclaw#quick-start) | 395k | Separate installing from onboarding, then give users a concrete check they can run. Architect OS should not copy automatic daemon installation. |
| [Ollama](https://docs.ollama.com/quickstart) | 188k | Show the first useful command, not just a successful installation. |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | 93k | Separate regular installation, pinned versions, upgrades and uninstallation from building from source. Do not adopt a pipe-to-shell installer as the only path. |
| [GitHub CLI](https://github.com/cli/cli#installation) | 47k | Put OS-specific packages in installation docs. Make release provenance and verification explicit. |
| [Supabase CLI](https://github.com/supabase/cli#getting-started) | 2.5k | A smaller but directly relevant example: keep local setup separate from a hosted project and name additional prerequisites when their features are used. |

Applied here: present one path to the first real Plan preview, defer account and connector setup until it is needed, keep the detailed architecture and evidence visible, and use the existing admitted launcher with committed examples. A successful compile was the old target. A valid pending Plan with a traceable acceptance criterion is the new target. This example does not demonstrate a live Step or delivery.

## Adoption bar before public promotion

1. **Distribution:** publish a versioned, integrity-verifiable distribution for the supported macOS and Linux targets. A user can install the demo without cloning and without separately locating the exact Node or running npm. Prove that the pinned runtime still meets the existing admission policy; do not bypass trusted runtime selection. Publish clear update and uninstall instructions that preserve user data unless removal is explicit.
2. **First use:** on clean supported macOS and Linux environments, measure time from the documented download to the first pending Plan. Initial target: under ten minutes on each host on an ordinary connection, no model account, no target repository, and no undocumented step. Record OS, architecture, duration and commands. Also measure whether new readers can find and run it without help.
3. **First real project:** separately verify a signed-in pilot from a real approved requirement through a supervised Step and a gate, including the path from refusal to understandable feedback. Only promote capabilities that have been proven. The Claude Code plugin is a client of the host, not evidence that the host prerequisite has disappeared.

Current limitation: the source checkout or archive still requires the exact Node and npm, plus the configured disk-space floors. A release channel with the runtime bundled and verified is a next implementation step, not a published installer.
