import type { RoadmapRow } from './architecture-reader.js';

// The roadmap of docs/technical-reference.md, « What comes next », as the views of the architecture read it: its marked
// rows, and what does not agree between them and the bricks that name them.

/** What the roadmap asks of a brick: its title, its mark, and the rows it names. */
interface Named {
  title: string;
  status: string;
  gap: readonly string[];
  roadmap: readonly string[];
}

/** The rows of « What comes next » that carry a mark: `next` with their label, `gap <id>` with their id and label. */
export function roadmapRows(markdown: string): RoadmapRow[] {
  const start = markdown.indexOf('\n## What comes next\n');
  if (start === -1) return [];
  const rest = markdown.slice(start + 1);
  const end = rest.indexOf('\n## ', 1);
  const section = end === -1 ? rest : rest.slice(0, end);
  const rows: RoadmapRow[] = [];
  for (const line of section.split('\n')) {
    const cell = /^\|\s*`(next|gap ([A-Z][A-Za-z0-9-]*))`\s+([^|]*?)\s*\|/.exec(line);
    if (!cell) continue;
    rows.push(
      cell[2] === undefined
        ? { mark: 'next', id: '', label: cell[3]! }
        : { mark: 'gap', id: cell[2], label: cell[3]! },
    );
  }
  return rows;
}

const namesOf = (row: RoadmapRow, bricks: readonly Named[]) =>
  bricks.filter((b) => b.status === 'gap' && b.gap.includes(row.id)).map((b) => b.title);

/** As a pull request does when the brick a gap row was named after leaves it: the row takes the name of one that holds it. */
export const renamedRows = (roadmap: readonly RoadmapRow[], bricks: readonly unknown[]): RoadmapRow[] =>
  roadmap.map((row) => {
    const names = row.mark === 'gap' ? namesOf(row, bricks as Named[]) : [];
    return names.length === 0 || names.includes(row.label) ? row : { ...row, label: names[0]! };
  });

/**
 * Every row the roadmap marks is drawn by a brick of that mark. A gap has one name: its row says the title of a brick that
 * holds it, since a reader who meets the gap on a picture looks for that name in the roadmap.
 */
export function roadmapDefects(roadmap: readonly RoadmapRow[], bricks: readonly Named[]): string[] {
  return roadmap.flatMap((row) => {
    if (row.mark === 'next')
      return bricks.some((b) => b.status === 'next' && b.roadmap.includes(row.label))
        ? []
        : [`What comes next holds the next row "${row.label}", which no brick names`];
    const titles = namesOf(row, bricks);
    if (titles.length === 0) return [`What comes next holds the gap row ${row.id}, which no brick names`];
    return titles.includes(row.label)
      ? []
      : [`What comes next names the gap ${row.id} "${row.label}", and its bricks "${titles.join('", "')}"`];
  });
}
