// The words every generated image of docs/diagrams/ shares (journal §204, §205): the four marks, the word of a mark on its
// badge, the escape of a text, and the forms no image may state (a count that moves, a commit). Each view draws with the
// paper kit (paper-kit.ts, journal §258); the catalogue was the last drawn in the Arial vocabulary that lived here, and
// it left with journal §270.

export type Status = 'ready' | 'next' | 'gap' | 'n/a';
export const STATUSES: readonly Status[] = ['ready', 'next', 'gap', 'n/a'];

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The word of a mark on its badge: `gap` with its ids, any other status as it is. */
export function badgeLabel(brick: { status: Status; gap: readonly string[] }): string {
  return brick.status === 'gap' ? `gap ${brick.gap.join(' ')}` : brick.status;
}

/** Words whose count changes with every pull request: no image states one (docs/readme-facts.json holds them). */
export const MOVING_COUNT = /\b\d[\d,.]*\s+(scenarios?|mutants?|tests?|commits?|files?|lines?|sections?)\b/i;
export const COMMIT_HASH = /\b[0-9a-f]{7,40}\b/;
