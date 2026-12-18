import {
  byUtf8,
  codeGraphFailure,
  interrupted,
  type CodeGraph,
  type CodeGraphProducer,
  type CodeGraphResult,
} from '../domain/code-graph.js';

/**
 * In-memory adapter of the CodeGraph port: the files of each repository given at construction, in the order of Codebase. No process and no
 * isolation: it serves the scenarios of the callers, so that the suite does not need the Codebase binary.
 */
export class InMemoryCodeGraph implements CodeGraph {
  constructor(
    private readonly repos: Readonly<Record<string, readonly string[]>>,
    private readonly producer: CodeGraphProducer,
  ) {}

  async files(repo: string, interruption?: AbortSignal): Promise<CodeGraphResult> {
    if (interruption?.aborted) return interrupted(interruption);
    const files = Object.hasOwn(this.repos, repo) ? this.repos[repo] : undefined;
    if (files === undefined) return codeGraphFailure('CODE_GRAPH_UNAVAILABLE', `no graph for ${repo}`);
    return { status: 'ok', graph: { files: [...files].sort(byUtf8), producer: this.producer } };
  }
}
