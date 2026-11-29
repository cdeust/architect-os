# Try your first Plan preview

This is a local example, not a live Step. It uses the production Plan command with sample inputs: an approved requirement, a proposal that covers it, and a sample host policy. No provider account or project connection is needed. Run it from your [installed Architect OS directory](../README.md#quick-start) with the runtime path exported:

```sh
./aos -- npm run --silent plan -- prepare \
  docs/examples/first-plan/define.json docs/examples/first-plan/proposal.json docs/examples/first-plan/policy.json
```

The command prints one JSON object. These are the fields to look for (abbreviated):

```text
status          pending
manifest.step   update-docs
files           brief.md and step.json
approval_sha256 SHA-256 of the preview manifest
```

`pending` means Architect OS prepared a preview, not that it approved the change. Read the generated brief and the acceptance IDs in the proposed Step. The fingerprint binds the specific inputs and proposed files; it is not an approval. The example doesn't write a Step folder, call an agent, modify a target project or open a pull request. Its builder name is deliberately a placeholder.

To see a refusal, copy the proposal and change its acceptance ID to `AC-099`. Pass your copy instead of the bundled proposal. The command returns `PLAN_INPUT_INVALID` and exits with status 2, without printing a preview.

When ready to use actual project inputs, follow [Define](define.md) and [Plan and Step admission](plan.md). Those paths have separate prerequisites, trusted inputs and explicit approval.
