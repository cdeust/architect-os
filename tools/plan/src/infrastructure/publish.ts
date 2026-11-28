import { publishStepIntake } from '@architect-os/sandbox';

export { insideCheckout } from '@architect-os/sandbox';

export function publishStepInputs(
  folder: string,
  step: string,
  files: Readonly<Record<string, string>>,
): void {
  publishStepIntake(folder, step, files, 'PLAN');
}
