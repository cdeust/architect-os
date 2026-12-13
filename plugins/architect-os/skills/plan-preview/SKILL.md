---
name: plan-preview
description: Prepare a local Architect OS Plan preview for operator review without approving or starting a Step.
disable-model-invocation: true
---

Use only an explicitly selected trusted Architect OS installation and three operator-selected inputs: the accepted Define JSON, the proposal or independently reviewed Plan JSON, and the host policy JSON. If anything is missing, ask instead of discovering paths in the target project or inventing a policy. Use absolute paths for the inputs. Ask the operator to confirm a new output file outside the launcher and the target worktree.

From the trusted launcher directory, run the documented `./aos -- npm run --silent plan -- prepare DEFINE PROPOSAL POLICY`, passing the selected files as separate quoted arguments. Save the result to the confirmed new output path without replacing an existing file. Preserve the exact bytes. If the host refuses, report its refusal and do not present an empty file as a preview. Use normal Bash approval prompts. Report the preview location and approval SHA-256 from the host output without quoting the input documents or including their contents in the chat.

The human-readable Plan is rendered by the host, in the parts, order and titles of its Plan form (`tools/plan/plan-form.json`), with `./aos -- npm run --silent plan -- summary DEFINE PROPOSAL POLICY`. There is no Plan template to fill: never write a Plan document yourself.

Stop at the preview. Do not create an approval record, change the policy, materialize, issue a receipt, launch a Step or deliver a pull request.
