import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findCredential } from '@architect-os/sandbox';
import {
  ArchitectureRefused,
  credentialShapes,
  loadSources,
  readModel,
  type Sources,
} from './architecture-files.js';
import { catalogueImage } from './catalogue-image.js';
import { explanationImage } from './explanation-image.js';
import { overviewImage } from './overview-image.js';

// The three views of docs/diagrams/, produced whole from docs/diagrams/architecture/ and the roadmap of
// docs/technical-reference.md (journal §204, §205): the overview on one page (overview.svg), one image per explanation
// (explain/<id>.svg) and the catalogue of every brick (architecture.svg). `npm run diagram:architecture` writes them;
// features/arch/architecture-diagram.feature, overview-diagram.feature and explanation-diagrams.feature require each
// committed file to equal what this produces. No part of them is written by hand.

export {
  ARCHITECTURE_DIR,
  ArchitectureRefused,
  REGENERATE,
  ROADMAP_FILE,
  loadSources,
  roadmapRows,
  type RoadmapRow,
  type Sources,
} from './architecture-files.js';
export { COMMIT_HASH, MOVING_COUNT } from './svg-kit.js';

export const ARCHITECTURE_IMAGE = join('docs', 'diagrams', 'architecture.svg');
export const OVERVIEW_IMAGE = join('docs', 'diagrams', 'overview.svg');
export const EXPLAIN_DIR = join('docs', 'diagrams', 'explain');

/** Every view, by its path from the root, from the sources; refused, with every reason, when one of them is broken. */
export function architectureImages(sources: Sources): Map<string, string> {
  const model = readModel(sources);
  const reasons: string[] = [];
  const images = new Map<string, string>();
  images.set(ARCHITECTURE_IMAGE, catalogueImage(model, reasons));
  images.set(OVERVIEW_IMAGE, overviewImage(model, reasons));
  for (const e of model.explanations)
    images.set(join(EXPLAIN_DIR, `${e.id}.svg`), explanationImage(e, model, reasons));
  // Every text each view draws, whatever field it came from, against the shapes of a credential.
  const shapes = credentialShapes(sources, reasons);
  for (const [path, svg] of images)
    for (const match of svg.matchAll(/>([^<>]+)</g)) {
      const shape = findCredential(match[1]!, shapes);
      if (shape !== undefined) reasons.push(`${path}: a text holds the shape of a credential, ${shape}`);
    }
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  return images;
}

/**
 * What `npm run diagram:architecture` does, under `root`: writes each view whole from its sources, only if it differs,
 * and returns the paths it wrote. It starts no process, writes no other file, and creates no directory but that of the
 * explanations when it is missing.
 */
export function writeArchitectureImages(root: string): string[] {
  const wrote: string[] = [];
  for (const [path, next] of architectureImages(loadSources(root))) {
    const file = join(root, path);
    let current: string | undefined;
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      current = undefined;
    }
    if (next === current) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    wrote.push(path);
  }
  return wrote;
}
