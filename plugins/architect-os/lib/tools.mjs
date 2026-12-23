import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { codebaseOf, engineEnvironment, missingOf, runtimeRoot, specOf } from './engine.mjs';
import { prepareEngine } from './setup.mjs';
import { stepState } from './state.mjs';

const text = (description) => ({ type: 'string', minLength: 1, description });
const flag = (description) => ({ type: 'boolean', description });
const seconds = (description) => ({ type: 'integer', minimum: 1, description });
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const WORKTREE = text('Absolute path of the Step worktree that prepare_project made.');
const readOnly = { readOnlyHint: true, openWorldHint: false };
const quoted = (word) => (/^[\w./:@%+=-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** The words of the command line of `architect-os-deliver`, from the values that are given. */
export const flags = (values) =>
  Object.entries(values).flatMap(([name, value]) =>
    value === undefined || value === false
      ? []
      : value === true
        ? [`--${name}`]
        : [`--${name}`, String(value)],
  );

/** The last JSON line a command printed: the outcome the host gives, when it gives one. */
function outcomeOf({ stdout }) {
  try {
    return JSON.parse(stdout.trim().split('\n').at(-1));
  } catch {
    return undefined;
  }
}

/** The command a person runs in a terminal: the host asks them there, and no tool can answer in their place. */
function terminalCommand({ pluginRoot, engine, env }, subcommand, values) {
  const program = join(pluginRoot, 'cli', 'architect-os-deliver');
  const words = [program, subcommand, ...flags({ launcher: engine.directory, ...values })];
  return `ARCHITECT_OS_RUNTIME_ROOT=${quoted(runtimeRoot(env))} ${words.map(quoted).join(' ')}`;
}

const plan = ({ define, reviewed_plan, directory }) => ({
  define,
  plan: reviewed_plan,
  policy: join(directory, 'policy.json'),
});

/** Starts or goes on with the planning, and keeps the documents of a reviewed one for the tools that follow. */
async function planning(context, mode, { worktree, answer }) {
  const step = stepState(context.dataRoot, worktree);
  const state = step.current(['session'], 'request');
  const values = {
    worktree: step.worktree,
    session: state.session,
    request: join(state.directory, 'request.json'),
  };
  if (answer !== undefined) {
    const answers = (state.answers ?? 0) + 1;
    values.answer = join(state.directory, `answer-${answers}.json`);
    writeFileSync(values.answer, `${JSON.stringify(answer)}\n`, { flag: 'wx', mode: 0o600 });
    step.keep({ answers });
  }
  const result = await context.deliver(mode, values);
  const outcome = outcomeOf(result);
  if (outcome?.status === 'reviewed')
    step.keep({ define: outcome.define, reviewed_plan: outcome.reviewed_plan });
  if (!result.stderr.includes('SPEC_INTENT_TERMINAL_REQUIRED')) return result;
  const command = terminalCommand(context, mode, values);
  const note = `The person confirms the text of their intent in their own terminal, with:\n${command}\nThen call plan_resume.\n`;
  return { ...result, stdout: `${result.stdout}${note}` };
}

async function request(context, input) {
  const { worktree, target, size, feature, intent, fast, model_preset, prd_context, account } = input;
  const step = stepState(context.dataRoot, worktree);
  const directory = step.open();
  return context.deliver('request', {
    step: step.step,
    worktree: step.worktree,
    target,
    feature,
    intent,
    'request-size': size,
    'request-out': join(directory, 'request.json'),
    'policy-out': join(directory, 'policy.json'),
    'prd-context': prd_context,
    'model-preset': model_preset,
    account,
    'session-limit': input.session_seconds,
    'build-limit': input.build_seconds,
    'review-limit': input.review_seconds,
    fast,
  });
}

async function planSummary(context, { worktree }) {
  const state = stepState(context.dataRoot, worktree).current(['define', 'reviewed_plan'], 'plan_start');
  const result = await context.deliver('plan-summary', plan(state));
  if (result.status !== 0) return result;
  const command = terminalCommand(context, 'plan-approve', plan(state));
  const note = `\n\nTo approve this Plan, the person runs this in their own terminal, reads it there and types approve:\n${command}\n`;
  return { ...result, stdout: `${result.stdout}${note}` };
}

async function materialize(context, { worktree }) {
  const step = stepState(context.dataRoot, worktree);
  const state = step.current(['define', 'reviewed_plan'], 'plan_start');
  const folder = join(state.directory, step.step);
  const result = await context.deliver('plan-materialize', { ...plan(state), 'step-folder': folder });
  if (result.status === 0) step.keep({ folder });
  return result;
}

async function admit(context, { worktree, target, specimens_out }) {
  const step = stepState(context.dataRoot, worktree);
  const state = step.current(['folder'], 'plan_materialize');
  const result = await context.deliver('admit', {
    ...plan(state),
    'step-folder': state.folder,
    worktree: step.worktree,
    target,
    'specimens-out': specimens_out,
  });
  if (result.status === 0) step.keep({ receipt: outcomeOf(result).path });
  return result;
}

async function runStep(context, { worktree }) {
  const step = stepState(context.dataRoot, worktree);
  const state = step.current(['folder', 'receipt'], 'admit');
  const result = await context.deliver('run-step', {
    worktree: step.worktree,
    'step-folder': state.folder,
    receipt: state.receipt,
  });
  if (result.status === 0) step.keep({ passed: outcomeOf(result).step });
  return result;
}

async function deliverStep(context, { worktree, until_ci }) {
  const step = stepState(context.dataRoot, worktree);
  const { passed } = step.current(['passed'], 'run_step');
  return context.deliver('deliver', {
    worktree: step.worktree,
    step: passed,
    until: until_ci ? 'ci' : undefined,
  });
}

async function prepareProject({ engine, run, env }, { project, step }) {
  const args = ['--', 'node', 'scripts/prepare-project.mjs', project, step];
  return run('./aos', args, { cwd: engine.directory, env: engineEnvironment(env) });
}

const printed = (value) => ({ status: 0, stdout: `${JSON.stringify(value, null, 2)}\n`, stderr: '' });

/** What is installed and what is not, read from the disk: nothing is started, nothing is written. */
async function status({ engine, env }) {
  const missing = missingOf(engine, env);
  const pins = missing.includes('engine')
    ? {}
    : { spec: specOf(engine.directory).commit, codebase: codebaseOf(engine.directory).version };
  return printed({
    engine: { from: engine.kind, commit: engine.commit, directory: engine.directory },
    pins,
    runtime_root: runtimeRoot(env),
    missing,
    next: missing.length === 0 ? 'prepare_project' : 'setup',
  });
}

async function setup(context) {
  const { run, say, engine, env } = context;
  const checked = async (file, args, options = {}) => {
    const result = await run(file, args, { cwd: homedir(), env, ...options });
    if (result.status !== 0) throw new Error(`SETUP_FAILED: ${file} ${args.join(' ')}\n${result.stderr}`);
    return result.stdout;
  };
  await prepareEngine({ ...context, run: checked, say });
  return status({ engine, env });
}

const verify = ({ pluginRoot, engine, env, run }) =>
  run(join(pluginRoot, 'cli', 'architect-os-check'), [engine.directory], {
    cwd: homedir(),
    env: engineEnvironment(env),
  });

/**
 * The tools, in the order of the work. Each one hands a command of the engine its arguments and gives back what it
 * answers; the engine decides. Nothing here approves: a Plan is approved by a person in a terminal of their own.
 */
export const TOOLS = [
  {
    name: 'status',
    description:
      'Say which Architect OS engine this plugin drives, the pinned Spec and Codebase, and what setup still has to install.',
    inputSchema: object({}),
    annotations: readOnly,
    call: status,
    early: true,
  },
  {
    name: 'setup',
    description:
      'Install what is missing: the engine at the commit of this plugin, its Node and dependencies, the pinned Spec server and the pinned Codebase binary. Needs the network and a few minutes the first time; a call after an interruption goes on from there.',
    inputSchema: object({}),
    call: setup,
    early: true,
  },
  {
    name: 'verify',
    description:
      'Compile the engine and check its architecture rules. It is not the full gate of the engine.',
    inputSchema: object({}),
    call: verify,
  },
  {
    name: 'prepare_project',
    description:
      'Make the Step worktree of a project: a new branch step/<step> under .claude/worktrees/<step>, from the commit the checkout is on. Never replaces a branch or a worktree, never pushes.',
    inputSchema: object(
      {
        project: text('Absolute path of the Git checkout of the project.'),
        step: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$', description: 'Name of the Step.' },
      },
      ['project', 'step'],
    ),
    call: prepareProject,
  },
  {
    name: 'request',
    description:
      'Prepare a planning request from a description of the change or from an intent file. Starts no model. A new call starts a new attempt and keeps the earlier one.',
    inputSchema: object(
      {
        worktree: WORKTREE,
        target: text(
          'Absolute path of the delivery target description the operator wrote, outside every checkout.',
        ),
        size: {
          type: 'string',
          enum: ['tiny', 'standard'],
          description: 'Size of the change, chosen by the person.',
        },
        feature: text('The change in plain words. Give this or intent, not both.'),
        intent: text('Absolute path of an intent file written with the capture-intent skill.'),
        prd_context: text('PRD context of Spec; feature when left out.'),
        fast: flag('Use the fast preset.'),
        model_preset: text('Absolute path of a model preset of the operator.'),
        account: text('Name of the account that pays; operator when left out.'),
        session_seconds: seconds('Limit of one planning session.'),
        build_seconds: seconds('Limit of one build session.'),
        review_seconds: seconds('Limit of one review session.'),
      },
      ['worktree', 'target', 'size'],
    ),
    call: request,
  },
  {
    name: 'plan_start',
    description:
      'Start the planning with the pinned Spec: drafting, then an independent review. Runs model sessions on the account of the person. Answers with a question, a reviewed Plan or a refusal.',
    inputSchema: object({ worktree: WORKTREE }, ['worktree']),
    call: (context, input) => planning(context, 'plan-start', input),
  },
  {
    name: 'plan_resume',
    description:
      'Go on with the planning: with the answer the person gave to the question of plan_start, or without one after an interruption.',
    inputSchema: object(
      {
        worktree: WORKTREE,
        answer: object(
          {
            run_id: text('run_id of the question.'),
            action_sha256: {
              type: 'string',
              pattern: '^[0-9a-f]{64}$',
              description: 'action_sha256 of the question.',
            },
            selected: {
              type: 'array',
              items: { type: 'string' },
              description: 'The labels the person chose, exactly.',
            },
            freeform: { type: 'string', description: 'What the person wrote; empty when nothing.' },
          },
          ['run_id', 'action_sha256', 'selected', 'freeform'],
        ),
      },
      ['worktree'],
    ),
    call: (context, input) => planning(context, 'plan-resume', input),
  },
  {
    name: 'plan_summary',
    description:
      'Show the reviewed Plan as the person will read it, and the command they run in their own terminal to approve it.',
    inputSchema: object({ worktree: WORKTREE }, ['worktree']),
    annotations: readOnly,
    call: planSummary,
  },
  {
    name: 'plan_materialize',
    description:
      'Write the inputs of the Step from the Plan the person approved. The engine refuses a Plan nobody approved.',
    inputSchema: object({ worktree: WORKTREE }, ['worktree']),
    call: materialize,
  },
  {
    name: 'admit',
    description: 'Ask the engine for the admission of the Step.',
    inputSchema: object(
      {
        worktree: WORKTREE,
        target: text('Absolute path of the delivery target description.'),
        specimens_out: text('New file for a copy of the proof, only when the person asks for one.'),
      },
      ['worktree', 'target'],
    ),
    call: admit,
  },
  {
    name: 'run_step',
    description:
      'Build and review the Step in its sandboxes. A refused pass is started again as long as each pass does better. It can last hours.',
    inputSchema: object({ worktree: WORKTREE }, ['worktree']),
    call: runStep,
  },
  {
    name: 'deliver',
    description: 'Push the work branch of a passed Step and open its pull request. Never merges.',
    inputSchema: object({ worktree: WORKTREE, until_ci: flag('Wait for the checks of the pull request.') }, [
      'worktree',
    ]),
    annotations: { openWorldHint: true },
    call: deliverStep,
  },
];
