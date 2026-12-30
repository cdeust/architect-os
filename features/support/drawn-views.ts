import { readFileSync } from 'node:fs';

// The views of docs/diagrams/ the static reading checks, as features/scripts/architecture-loop.py takes them: the
// views that mark their bricks by position; the views that say how the loop works, which mark none, the
// explanation of one feature by the flag that names its role.
export const CATALOGUE = 'docs/diagrams/architecture.svg';
export const OVERVIEW = 'docs/diagrams/overview.svg';
export const FEATURE = 'docs/diagrams/explain/e2e-feature.svg';
export const FIRST_PLAN = 'docs/diagrams/explain/first-plan.svg';
// The first picture of the README, held equal to its files by features/arch/hero-diagram.feature.
export const HERO = 'docs/diagrams/hero.svg';
// The explanations, in the order the documents show them: the first under the quick start of the README, the others on
// docs/pictures.md (embedded-views.ts).
export const EXPLANATIONS = [
  FIRST_PLAN,
  FEATURE,
  'docs/diagrams/explain/credentials.svg',
  'docs/diagrams/explain/pr-to-main.svg',
  'docs/diagrams/explain/proofs.svg',
  'docs/diagrams/explain/refused-pass.svg',
  'docs/diagrams/explain/scheduled.svg',
  'docs/diagrams/explain/gateway-call.svg',
];
// The view of the playbook, shown after the explanations; its static reading is features/arch/playbook-diagram.feature.
export const PLAYBOOK = 'docs/diagrams/playbook.svg';
// The view the three repositories share, held equal to its files by features/arch/three-repositories-diagram.feature.
export const TOGETHER = 'docs/diagrams/three-repositories.svg';
// The view of the sandbox profiles, held equal to them by features/arch/isolation-diagram.feature.
export const ISOLATION = 'docs/diagrams/isolation-profiles.svg';
// The image of each part of the catalogue, one per anchor of frame.json: the ledger alone marks no brick by its status.
const { anchors } = JSON.parse(
  readFileSync(new URL('../../docs/diagrams/architecture/frame.json', import.meta.url), 'utf8'),
) as { anchors: { id: string; kind: string }[] };
const partsOf = (ledger: boolean) =>
  anchors.filter((a) => (a.kind === 'ledger') === ledger).map((a) => `docs/diagrams/catalogue/${a.id}.svg`);
export const MARKED = [OVERVIEW, CATALOGUE, ...partsOf(false)];
export const UNMARKED = [HERO, TOGETHER, ISOLATION, ...EXPLANATIONS, ...partsOf(true)];

export function loopArguments(replace: Record<string, string> = {}): string[] {
  const at = (path: string) => replace[path] ?? path;
  return [
    '-B',
    'features/scripts/architecture-loop.py',
    ...MARKED.map(at),
    ...UNMARKED.flatMap((path) => ['--unmarked', at(path)]),
    '--feature',
    at(FEATURE),
  ];
}
