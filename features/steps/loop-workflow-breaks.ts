// The broken copies of the entry and of the stage of the loop (features/descriptive/loop-workflows.feature): each one
// changes one thing of the committed workflow, and the rules of loop-workflows.ts refuse it.
import assert from 'node:assert/strict';
import { openaiSandbox } from './loop-jobs.js';

const at = (text: string, find: string, replace: string): string => {
  assert.ok(text.includes(find), `the committed workflow no longer holds ${JSON.stringify(find)}`);
  return text.replace(find, replace);
};

/** What makes a copy of the entry of the loop broken, by the words of the feature. */
export const ENTRY_BREAKS: Record<string, (yaml: string) => string> = {
  'with a permission': (yaml) => at(yaml, 'permissions: {}\n', 'permissions:\n  contents: write\n'),
  'that names a secret': (yaml) =>
    at(yaml, "        run: 'true'\n", '        run: echo ${{ secrets.GITHUB_TOKEN }}\n'),
  'with a checkout': (yaml) =>
    at(
      yaml,
      "        run: 'true'\n",
      "        run: 'true'\n      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803\n",
    ),
  'that cancels an entry': (yaml) =>
    at(
      yaml,
      'permissions: {}\n',
      'permissions: {}\n\nconcurrency:\n  group: loop-entry\n  cancel-in-progress: true\n',
    ),
  'in a concurrency group': (yaml) =>
    at(yaml, 'permissions: {}\n', 'permissions: {}\n\nconcurrency: loop-entry-${{ github.ref }}\n'),
  'with a limit of time': (yaml) => at(yaml, '    steps:\n', '    timeout-minutes: 1\n    steps:\n'),
  'on every branch': (yaml) => at(yaml, "    branches: ['step/**']\n", "    branches: ['**']\n"),
  'on a pull request target': (yaml) => at(yaml, 'on:\n  push:\n', 'on:\n  pull_request_target:\n'),
};

// Exercise the exact job. Similar fields may also occur on the other provider's runner.
function inJob(yaml: string, id: string, find: string, replace: string) {
  const match = '\n  ' + id + ':\n';
  const start = yaml.indexOf(match);
  assert.notEqual(start, -1, id);
  const rest = yaml.slice(start + match.length);
  const end = rest.search(/\n  [a-z-]+:\n/);
  const job = end < 0 ? rest : rest.slice(0, end);
  return yaml.slice(0, start) + match + at(job, find, replace) + rest.slice(job.length);
}

/** What makes a copy of the stage of the loop broken, by the words of the feature. */
export const STAGE_BREAKS: Record<string, (yaml: string) => string> = {
  'with a shared OpenAI key': (yaml) =>
    at(yaml, 'permissions: {}', 'permissions: {}\nenv:\n  OPENAI_API_KEY: ${{ vars.OPENAI_API_KEY }}'),
  'whose decision ignores the entry on failure': (yaml) =>
    at(yaml, "github.event.workflow_run.conclusion == 'success'", 'true'),
  'whose decision loads an untrusted action': (yaml) =>
    inJob(yaml, 'decide', 'actions/setup-node@', 'untrusted/setup-node@'),
  'whose decision disables the global namespace policy for OpenAI': (yaml) =>
    inJob(yaml, 'decide', openaiSandbox, 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0'),
  'whose decision treats an unknown provider as Claude': (yaml) =>
    inJob(yaml, 'decide', '  anthropic)', '  anthropic|other)'),
  'whose decision substitutes Claude for the selected provider': (yaml) =>
    inJob(
      yaml,
      'decide',
      'AOS_STAGE_PROVIDER: ${{ steps.decision.outputs.provider }}',
      'AOS_STAGE_PROVIDER: anthropic',
    ),
  'whose decision exposes the account to every step': (yaml) =>
    inJob(
      yaml,
      'decide',
      '    outputs:',
      '    env:\n      ID: ${{ vars.AOS_OPENAI_SERVICE_ACCOUNT_ID }}\n    outputs:',
    ),
  'whose OpenAI Spec takes a Claude secret': (yaml) =>
    inJob(
      yaml,
      'generate-openai',
      'AOS_OPENAI_GRANT: ${{ vars.AOS_OPENAI_GRANT }}',
      'CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
    ),
  'whose OpenAI Build takes a stored key': (yaml) =>
    inJob(
      yaml,
      'build-openai',
      'AOS_OPENAI_GRANT: ${{ vars.AOS_OPENAI_GRANT }}',
      'OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}',
    ),
  'whose OpenAI Spec can run for another provider': (yaml) =>
    inJob(yaml, 'generate-openai', "needs.decide.outputs.provider == 'openai'", 'true'),
  'whose OpenAI Build weakens main': (yaml) =>
    inJob(yaml, 'build-openai', "github.ref == 'refs/heads/main'", 'true'),
  'whose OpenAI Spec lacks the protected environment': (yaml) =>
    inJob(yaml, 'generate-openai', 'environment: openai-bot', 'environment: another'),
  'whose OpenAI Build has no identity': (yaml) =>
    inJob(yaml, 'build-openai', 'id-token: write', 'id-token: none'),
  'whose OpenAI Build weakens the global namespace policy': (yaml) =>
    inJob(
      yaml,
      'build-openai',
      './aos -- sh tools/runtime/check-openai-sandbox.sh',
      'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0',
    ),
  'whose OpenAI Build uses the head checkout': (yaml) =>
    inJob(
      yaml,
      'build-openai',
      "ref: '${{ github.sha }}'",
      "ref: '${{ github.event.workflow_run.head_sha }}'",
    ),
  'whose OpenAI Build takes the wrong account': (yaml) =>
    inJob(yaml, 'build-openai', 'vars.AOS_OPENAI_SERVICE_ACCOUNT_ID', 'vars.AOS_OPENAI_IDENTITY_PROVIDER_ID'),
  'whose OpenAI Spec lacks a trusted attempt': (yaml) =>
    inJob(yaml, 'generate-openai', 'needs.decide.outputs.stage_attempt == github.run_attempt', 'true'),
  'whose OpenAI Spec can restore a cache': (yaml) =>
    inJob(yaml, 'generate-openai', 'package-manager-cache: false', 'package-manager-cache: true'),
  'whose OpenAI Build runner can publish': (yaml) =>
    inJob(yaml, 'build-openai', 'pull-requests: read', 'pull-requests: write'),
  'that publishes a failed OpenAI Build': (yaml) =>
    inJob(yaml, 'deliver-build', "needs.build-openai.result == 'success'", 'true'),
  'that publishes both Spec producers': (yaml) =>
    inJob(
      yaml,
      'deliver-spec',
      "needs.generate-spec.result == 'skipped'",
      "needs.generate-spec.result == 'success'",
    ),
  'that substitutes a Claude digest for OpenAI': (yaml) =>
    inJob(
      yaml,
      'deliver-spec',
      'needs.generate-openai.outputs.files_sha256',
      'needs.generate-spec.outputs.files_sha256',
    ),
  'that substitutes a Claude artifact for OpenAI': (yaml) =>
    inJob(yaml, 'deliver-build', 'needs.build-openai.outputs.artifact_id', 'needs.build.outputs.artifact_id'),
  'whose reservation checks the wrong OpenAI identity': (yaml) =>
    inJob(yaml, 'decide', 'vars.AOS_OPENAI_IDENTITY_PROVIDER_ID', 'vars.AOS_OPENAI_SERVICE_ACCOUNT_ID'),
  'whose reservation requests an identity token': (yaml) =>
    inJob(yaml, 'decide', '      checks: write', '      checks: write\n      id-token: write'),
  'whose reservation lacks the grant declaration': (yaml) =>
    inJob(yaml, 'decide', 'AOS_OPENAI_GRANT: ${{ vars.AOS_OPENAI_GRANT }}', 'AOS_OPENAI_GRANT: unchecked'),
  'that publishes an unverified Build': (yaml) => at(yaml, "needs.build.result == 'success'", 'true'),
  'that reuses a Build attempt': (yaml) =>
    at(yaml, 'needs.decide.outputs.stage_attempt == github.run_attempt', 'true'),
  'that skips the delivery of a Build started again': (yaml) =>
    inJob(
      yaml,
      'deliver-build',
      'needs.decide.outputs.base_sha == github.sha',
      'needs.decide.outputs.base_sha == github.sha && needs.decide.outputs.stage_attempt == github.run_attempt',
    ),
  'that uploads the whole Build workspace': (yaml) => at(yaml, '/candidate/', '/'),
  'whose refused Build is not kept': (yaml) =>
    at(yaml, '          path: ${{ runner.temp }}/refused-build/\n', ''),
  'whose Build has the whole time of its job': (yaml) => at(yaml, '        timeout-minutes: 350\n', ''),
  'whose Build is not kept when its run is cancelled': (yaml) =>
    at(yaml, '        if: failure() || cancelled()\n', '        if: failure()\n'),
  'that selects a different Build workflow': (yaml) =>
    at(yaml, 'workflows/build-delivery.yml', 'workflows/other.yml'),
  'without the occupancy check': (yaml) => at(yaml, 'scripts/check-spec-base.mjs', 'scripts/other.mjs'),
  'without the reservation': (yaml) => at(yaml, 'scripts/spec-attempt.mjs', 'scripts/other.mjs'),
  'with a substituted graph': (yaml) =>
    at(yaml, 'needs.decide.outputs.define_grounding_sha256', 'needs.decide.outputs.intent_feature_sha256'),
  'with an unpinned reader': (yaml) => at(yaml, 'tools/runtime/provision-codebase.sh', 'other.sh'),
  'with a recycled attempt': (yaml) => at(yaml, 'needs.decide.outputs.stage_attempt', 'github.run_attempt'),
  'without producer verification': (yaml) => at(yaml, 'scripts/provision-spec.mjs', 'scripts/other.mjs'),
  'whose generation is outside the environment of the subscription': (yaml) =>
    at(yaml, '    environment: claude-bot\n', ''),
  'whose build is outside the environment of the subscription': (yaml) => {
    const build = yaml.indexOf('\n  build:\n');
    assert.notEqual(build, -1, 'the committed workflow no longer has the job build');
    return yaml.slice(0, build) + at(yaml.slice(build), '    environment: claude-bot\n', '');
  },
  'whose decision holds the subscription': (yaml) =>
    at(
      yaml,
      '          GITHUB_TOKEN: ${{ github.token }}',
      '          GITHUB_TOKEN: ${{ github.token }}\n          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
    ),
  'whose generation asks for an identity token': (yaml) =>
    at(
      yaml,
      '    timeout-minutes: 360\n    permissions:\n',
      '    timeout-minutes: 360\n    permissions:\n      id-token: write\n',
    ),
  'whose generation has no sandbox for its sessions': (yaml) =>
    at(yaml, '      - name: Provision the sandbox of the sessions\n', '      - name: Another step\n'),
  'with a moving generation head': (yaml) =>
    at(yaml, 'EXECUTION_SHA: ${{ needs.decide.outputs.execution_sha }}', 'EXECUTION_SHA: ${{ github.sha }}'),
  'with a different artifact': (yaml) => at(yaml, 'needs.generate-spec.outputs.artifact_id', 'github.run_id'),
  'without a verified file digest': (yaml) =>
    at(yaml, 'needs.generate-spec.outputs.files_sha256', 'github.sha'),
  'with the app key during generation': (yaml) =>
    at(
      yaml,
      '          INTENT_SOURCE_SHA256:',
      '          KEY: ${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}\n          INTENT_SOURCE_SHA256:',
    ),
  'without its workspace build': (yaml) =>
    at(yaml, './aos -- npm exec --no -- tsc -b tools/loop', './aos -- npm --version'),
  'that exports the reporting head': (yaml) =>
    at(yaml, 'steps.decision.outputs.execution_sha', 'github.event.workflow_run.head_sha'),
  'that replaces the original base': (yaml) => at(yaml, 'steps.decision.outputs.base_sha', 'github.sha'),
  'that exports the unparsed branch': (yaml) =>
    at(yaml, 'steps.decision.outputs.step_name', 'github.event.workflow_run.head_branch'),
  'that confuses the two digests': (yaml) =>
    at(yaml, 'steps.decision.outputs.intent_feature_sha256', 'steps.decision.outputs.intent_source_sha256'),
  'that disconnects the decision': (yaml) => at(yaml, 'id: decision', 'id: other'),
  'that writes the contents': (yaml) => at(yaml, '      contents: read #', '      contents: write #'),
  'that writes the pull requests': (yaml) =>
    at(yaml, '      pull-requests: read #', '      pull-requests: write #'),
  'that asks for an identity token': (yaml) =>
    at(yaml, '      checks: write #', '      id-token: write\n      checks: write #'),
  'that names a secret': (yaml) =>
    at(
      yaml,
      '          GITHUB_TOKEN: ${{ github.token }}',
      '          GITHUB_TOKEN: ${{ secrets.LOOP_TOKEN }}',
    ),
  'that checks out the head': (yaml) =>
    at(yaml, 'ref: ${{ inputs.launcher || github.sha }}', 'ref: ${{ github.event.workflow_run.head_sha }}'),
  'that runs the code of the repository that calls it': (yaml) =>
    at(yaml, '          repository: cdeust/architect-os\n', ''),
  'whose Build runs the launcher of a branch': (yaml) =>
    inJob(yaml, 'build', 'ref: ${{ inputs.launcher || github.sha }}', 'ref: main'),
  'that a target calls without naming a launcher': (yaml) =>
    at(yaml, '        required: true\n    secrets:', '        required: false\n    secrets:'),
  'whose decision reads a target nothing placed': (yaml) =>
    inJob(yaml, 'decide', 'scripts/place-target.mjs', 'scripts/other.mjs'),
  'whose Build does not name the launcher it places a target for': (yaml) =>
    inJob(yaml, 'build', 'AOS_LAUNCHER: ${{ inputs.launcher }}', 'AOS_LAUNCHER: ${{ github.sha }}'),
  'whose preparation of a target holds the subscription': (yaml) =>
    inJob(
      yaml,
      'prepare',
      '        id: install\n',
      '        id: install\n        env:\n          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n',
    ),
  'whose preparation of a target is told the token of its job': (yaml) =>
    inJob(
      yaml,
      'prepare',
      '        id: install\n',
      '        id: install\n        env:\n          GITHUB_TOKEN: ${{ github.token }}\n',
    ),
  'whose preparation of a target enters an environment': (yaml) =>
    inJob(yaml, 'prepare', '    runs-on:', '    environment: delivery\n    runs-on:'),
  'whose preparation of a target can write its repository': (yaml) =>
    inJob(yaml, 'prepare', 'contents: read', 'contents: write'),
  'that installs a target in the job that holds the subscription': (yaml) =>
    inJob(yaml, 'build', 'target-environment.mjs restore', 'target-environment.mjs prepare'),
  'that builds a target whose preparation failed': (yaml) =>
    inJob(yaml, 'build', "needs.prepare.result == 'success'", 'true'),
  'whose Build takes the environment of no digest': (yaml) =>
    inJob(
      yaml,
      'build',
      'ENVIRONMENT_SHA256: ${{ needs.prepare.outputs.sha256 }}',
      'ENVIRONMENT_SHA256: any',
    ),
  'that hides the launcher from the delivery of a Build': (yaml) =>
    inJob(yaml, 'deliver-build', '      launcher: ${{ inputs.launcher }}\n', ''),
  'that hides the launcher from the delivery of a Spec': (yaml) =>
    inJob(yaml, 'deliver-spec', '      launcher: ${{ inputs.launcher }}\n', ''),
  'that keeps the credentials': (yaml) =>
    at(yaml, '          persist-credentials: false', '          persist-credentials: true'),
  'that runs another command': (yaml) =>
    at(yaml, 'npm run --silent loop -- decide', 'npm run --silent loop -- decide && bash steps.sh'),
  'without the guard of the repository': (yaml) =>
    at(yaml, '      && github.event.workflow_run.head_repository.full_name == github.repository\n', ''),
  'without the guard of the push': (yaml) =>
    at(yaml, "      github.event.workflow_run.event == 'push'\n      && ", '      '),
  'waiting for another workflow': (yaml) =>
    at(yaml, '    workflows: [Loop entry]', '    workflows: [Loop entry, Claude review request]'),
  'on a run of main': (yaml) => at(yaml, "    branches: ['step/**']", "    branches: [main, 'step/**']"),
  'that groups two branches': (yaml) =>
    at(yaml, '-${{ github.event.workflow_run.head_branch }}\n  cancel', '\n  cancel'),
  'that cancels a running stage': (yaml) => at(yaml, 'cancel-in-progress: false', 'cancel-in-progress: true'),
  'that hides main from history': (yaml) => at(yaml, 'run-name: Loop stage', 'run-name: Loop'),
  'with an undecided stage': (yaml) =>
    at(yaml, "(needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan')", 'true'),
};
