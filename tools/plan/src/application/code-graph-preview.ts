import type { CodeGraphFiles, CodeGraphProducer } from '../domain/code-graph.js';

/**
 * What the code graph says of the files a Plan names (journal §274, step 5; §276): data beside the Plan, never a
 * refusal. A path the graph does not hold is either a file the Plan creates or a path that does not exist; `files` of a
 * proposal does not say which (packages/contracts/src/plan.ts, `planFiles`), so nothing here may refuse or bind an
 * approval until Spec carries the kind of change per path.
 */
export interface CodeGraphPreview {
  readonly repo: string;
  readonly known: readonly string[];
  readonly unknown: readonly string[];
  readonly graph_files: number;
  readonly producer: CodeGraphProducer;
  readonly approval_binding: 'none';
}

export function codeGraphPreview(
  repo: string,
  paths: readonly string[],
  graph: CodeGraphFiles,
): CodeGraphPreview {
  const held = new Set(graph.files);
  return {
    repo,
    known: paths.filter((path) => held.has(path)),
    unknown: paths.filter((path) => !held.has(path)),
    graph_files: graph.files.length,
    producer: graph.producer,
    approval_binding: 'none',
  };
}
