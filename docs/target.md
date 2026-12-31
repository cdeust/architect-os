# Run the loop in another repository

The loop that delivered [the first complete run](loop-in-detail.md#how-far-real-runs-have-gone) can work in a repository other than this one. That repository, the target, holds six small files. They call the workflows of Architect OS at one frozen commit, so there is one loop and one code. You start with a form on GitHub, and every decision after it is the merge of a pull request. Nothing is typed in a terminal.

**It has run offline only.** A Python project named otherwise than this one, with `aos` as its default branch, went from its intent to the draft pull request of its Build, with a scripted GitHub and stand-ins for the models ([journal §510](design/journal/510.md)). No target has called these workflows on GitHub yet.

## What happens, in the target

| You                                                     | The loop                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Send the form **Intent delivery**: a name, the intent   | Opens the pull request of the intent                                                                  |
| Approve and merge it                                    | Writes the Spec, has it reviewed, opens its pull request                                              |
| Approve and merge the Spec                              | Writes the Plan, has it reviewed, opens its pull request                                              |
| Approve and merge the Plan                              | Installs the project, builds, plays its checks, reviews, runs its CI on a trial branch, opens a draft |
| Approve and merge the Build                             | Prepares a branch with that change alone, and writes a link on the merged pull request                |
| Follow the link, write your text, open the pull request | Nothing: the maintainer decides                                                                       |

When a stage is refused, or when you close its pull request, start again under another name. The generation of a stage is reserved once and never released.

## What you need

- **Your own account owns the target.** The form checks that its sender is the owner, so a repository of an organization cannot start it today.
- **The delivery application** of the description, installed on the target. It opens the pull requests, because GitHub does not let you approve your own.
- **A Claude subscription token.** It pays the model sessions.
- **A CI that runs on the trial branch.** The delivery waits for the jobs the description names. A workflow that listens to `branches: ['*']` ignores a name with a slash: the prefixes of the template have none.

The OpenAI route runs in this repository alone for now: its identity is bound to this repository.

## Settle a target

1. Fork or choose the repository, and turn on its **Actions** tab. GitHub keeps Actions off in a new fork.
2. Create the branch `aos` from the default branch, and copy the six files on it. `<commit>` is the 40 characters of a commit of the `main` of Architect OS. A branch or a tag is refused.

   ```sh
   cp -R <architect-os>/plugins/architect-os/templates/target/. .
   grep -rl LAUNCHER_COMMIT .github/workflows | xargs perl -pi -e 's/LAUNCHER_COMMIT/<commit>/g'
   ```

3. Fill [`.aos/target.json`](../plugins/architect-os/templates/target/.aos/target.json). The template is the one for Pygments; the next section says what each part means.
4. Commit, push, and make `aos` the default branch. GitHub starts the form and the stages from the default branch alone.
5. In the settings of the repository:
   - allow squash merges only. The branch for the maintainer refuses a merge of two parents.
   - create the environment `delivery`, for the branch `aos` alone, with the secret `AOS_DELIVERY_APP_PRIVATE_KEY` and the variable `AOS_DELIVERY_APP_CLIENT_ID`.
   - create the environment `claude-bot`, for the branch `aos` alone, with the secret `CLAUDE_CODE_OAUTH_TOKEN`.
   - protect `aos`: a change goes through a pull request.
   - ask your approval before the workflows of any outside contributor run.

A missing application stops the first job that needs it, with `DELIVERY_APPLICATION_ABSENT`. That is the pull request of the intent, before any model is paid. A missing subscription stops the Spec with `LOOP_SUBSCRIPTION_TOKEN_INVALID`, and that attempt is spent: start again under another name.

**The key of the application is worth more than the target.** It opens every repository where the application is installed. A target whose secrets you trust less deserves an application of its own.

## The six files

| File                                    | What it does                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `.github/workflows/loop-entry.yml`      | An empty job. A push on a step branch starts it, and its end starts the stage                         |
| `.github/workflows/loop-stage.yml`      | Calls the stages at the frozen commit, with the permissions and the two secrets they ask for          |
| `.github/workflows/intent-delivery.yml` | The form                                                                                              |
| `.github/workflows/upstream-branch.yml` | After a push of `aos`, prepares the branch for the maintainer ([journal §506](design/journal/506.md)) |
| `.aos/target.json`                      | The description of the target                                                                         |
| `reflection/errors.json`                | The ledger of past errors that a Step reads. It starts empty                                          |

None of them ever reaches the maintainer, nor do `steps/` and `reflection/`: the list is closed and lives in the code (`tools/deliver/src/domain/loop-paths.ts`).

In the description:

- `repository` and `destination` are the target and its default branch. A description that names another repository is refused.
- `upstream` is the repository and the branch of the maintainer, and the author of the commit made for them. That name and that address are published. Leave `upstream` out when the target is your own project.
- `prepare` installs the project: the commands, and the one folder they fill. Its name ends by `/aos-environment`, outside the checkout.
- `requires.step.checks` are the commands that judge each pass, eight at most. They run in a sandbox without network, where the checkout is read-only and `$TMPDIR` is writable. A check that has to write works on a copy, as `mapfiles` and `firstchars` do.
- `requires.ci` is the workflow of the project and the jobs that must pass on the trial branch.
- `operators` are the numeric identifiers of the accounts whose merges count: `gh api users/<name> --jq .id`.

Try the commands of `prepare` and of the checks by hand on Ubuntu 24.04 first. A check that fails without the change refuses every pass after it was paid.

## Where the code of the target runs

The files of the target are text the loop did not write. Its code runs in three places, and none of them holds a secret:

- **`loop / prepare target`** plays `prepare`, with the network. The job is given no secret, and the commands are told `PATH`, `HOME`, `TMPDIR`, `LANG` and `CI` alone. What they fill goes to the Build as an archive named by its SHA-256, and the Build puts it back without running it.
- **The sandbox of the checks and of the sessions**, in the Build.
- **`upstream / check`**, which plays the checks again on the commit for the maintainer.

An installed package can make a check say it passed. It cannot reach a secret nor change what is published. The independent review, the CI of the project and your own merge come after it.

## Move to another commit of Architect OS

Change the commit everywhere it is written, in one pull request on `aos`. A job refuses with `TARGET_LAUNCHER_NOT_FROZEN` when a file calls one commit and names another. Do it between two features: a stage reads the files of `aos` as they are when it starts.
