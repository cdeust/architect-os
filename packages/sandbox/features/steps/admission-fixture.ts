import { createHash } from 'node:crypto';
import type { StepAdmissionSubject } from '../../src/step-admission.js';
import { rubricDimension, rubricFile } from '../../src/review-rubric.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const files = (entries: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.keys(entries)
      .sort()
      .map((key) => [key, hash(entries[key]!)]),
  );

export function admittedFixture(
  subject: StepAdmissionSubject,
  approvedManifest?: {
    version: number;
    run_id: string;
    step: string;
    source_sha256: Record<string, string>;
    files_sha256: Record<string, string>;
  },
) {
  const author = { provider: 'openai', model: 'fixture-author' };
  const reviewer = { provider: 'google', model: 'fixture-reviewer' };
  const review = { drafter: author, reviewer, status: 'clear' };
  const define_sha256 = subject.define_sha256 ?? hash('fixture Define');
  const slots = [
    {
      role: 'build',
      model: subject.step.build.model,
      provider: subject.step.build.provider,
      prompt: 'prompts/build.md',
    },
    ...subject.step.scouts.map(({ name, model }) => ({
      role: 'scout:' + name,
      model,
      provider: 'anthropic',
      prompt: 'prompts/scout.md',
    })),
    ...subject.step.reviews.map(({ name, model, dimension, provider }) => {
      const rubric = rubricDimension(dimension);
      return {
        role: 'review:' + name,
        model,
        provider,
        prompt: 'prompts/review.md',
        // A review by dimension is proven with the rubric it receives (O.3d).
        ...(rubric === undefined ? {} : { rubric: rubricFile(rubric) }),
      };
    }),
    ...(subject.step.freshInputs?.enabled
      ? [
          {
            role: 'fresh',
            model: subject.step.freshInputs.model,
            provider: 'anthropic',
            prompt: 'prompts/fresh.md',
          },
        ]
      : []),
  ];
  const expected = { verdict: 'pass', findings: [] };
  const caseInput = { id: 'trace-a-local-receipt', input_sha256: hash('Replay a saved receipt'), expected };
  // A review prompt is proven on a case with a status for each acceptance criterion (R2).
  const reviewCase = {
    ...caseInput,
    expected: { ...expected, criteria: [{ id: 'AC-001', status: 'met' }] },
  };
  const manifest = approvedManifest ?? {
    version: 1,
    run_id: 'fixture-run',
    step: subject.name,
    source_sha256: {
      define: define_sha256,
      proposal: subject.proposal_sha256 ?? hash('fixture Plan'),
      reviewed_plan: subject.reviewed_plan_sha256 ?? hash('fixture proposal receipt'),
      policy: hash('fixture policy'),
    },
    // plan.md shows the digest of the manifest: it stands outside it, bound by the approval (journal, §282).
    files_sha256: files(
      Object.fromEntries(Object.entries(subject.inputs).filter(([name]) => name !== 'plan.md')),
    ),
  };
  const document = subject.inputs['plan.md'];
  const payload = {
    step: subject.name,
    worktree: {
      root: subject.worktree,
      ...subject.tree,
    },
    manifest,
    approval:
      document === undefined
        ? { version: 1, decision: 'approve', approval_sha256: hash(JSON.stringify(manifest)) }
        : {
            version: 2,
            decision: 'approve',
            approval_sha256: hash(JSON.stringify(manifest)),
            document_sha256: hash(document),
          },
    inputs_sha256: files(subject.inputs),
    launcher_sha256: hash(JSON.stringify(files(subject.launcher))),
    define: { sha256: define_sha256, review },
    plan: {
      sha256: subject.proposal_sha256 ?? hash('fixture Plan'),
      define_sha256,
      raw_receipt_sha256: subject.reviewed_plan_sha256 ?? hash('fixture proposal receipt'),
      review,
    },
    specimens: slots.map(({ role, model, provider, prompt, ...slot }) => ({
      role,
      model: {
        provider: provider ?? 'anthropic',
        model,
      },
      ...(provider === 'openai'
        ? { native_backend: 'docker', host_policy_sha256: hash('fixture decision of the operator') }
        : {}),
      prompt_sha256: hash(subject.launcher[prompt]!),
      ...('rubric' in slot ? { rubric_sha256: hash(subject.launcher[slot.rubric as string]!) } : {}),
      oracle_sha256: hash('The receipt is named and correctly attributed'),
      ...(role.startsWith('review:')
        ? {
            cases_sha256: hash(JSON.stringify([reviewCase])),
            results: [{ ...reviewCase, observed: reviewCase.expected }],
          }
        : {
            cases_sha256: hash(JSON.stringify([caseInput])),
            results: [{ ...caseInput, observed: expected }],
          }),
    })),
    target: {
      path: '/fixture/target.json',
      sha256: hash('fixture target'),
      repository: 'cdeust/architect-os',
      destination: 'main',
    },
    ...(subject.step.pass === undefined
      ? {}
      : {
          relaunch: {
            pass: subject.step.pass.number,
            after: subject.step.pass.after,
            previous_admission_sha256: hash('fixture previous admission'),
            record_sha256: subject.step.pass.record_sha256,
          },
        }),
  };
  return { version: 1, approved_sha256: hash(JSON.stringify(payload)), payload };
}
