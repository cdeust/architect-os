import { isDeepStrictEqual } from 'node:util';
import { StepNameSchema } from './steps.js';

/** Reserved for review documents. The underscore prevents a collision with any Step name. */
export const REVIEW_ROOT = 'steps/_review';

export function reviewFolder(name: string): string {
  return REVIEW_ROOT + '/' + StepNameSchema.parse(name);
}

/** Structural check only. The stage consumers bind the contents and the forge supplies approval. */
export function completeReviewTree(files: readonly { path: string; mode: string; size: number }[]): boolean {
  const intent = ['intent.md'];
  const spec = [...intent, 'spec.md', 'define.json', 'define-review.json'];
  const plan = [...spec, 'plan.md', 'reviewed-plan.json', 'policy.json'];
  const layouts = [intent, spec, plan].map((names) => names.toSorted());
  const folders = new Map<string, string[]>();
  for (const { path, mode, size } of files) {
    const [, , name, file] = path.split('/');
    if (!StepNameSchema.safeParse(name).success || path !== reviewFolder(name!) + '/' + file) return false;
    if (mode !== '100644' || !(size > 0)) return false;
    const names = folders.get(name!) ?? [];
    names.push(file!);
    folders.set(name!, names);
  }
  for (const names of folders.values()) {
    names.sort();
    if (!layouts.some((layout) => isDeepStrictEqual(layout, names))) return false;
  }
  return folders.size > 0;
}
