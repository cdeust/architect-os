import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { SandboxCodeGraph } from '../../src/infrastructure/sandbox-code-graph.js';

export const PAGED_VERSION = '0.17.0';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
const description = 'Explain `total` and `tax` in `billing.ts`';
const stats = { nodes: 7, edges: 3, communities: 1, processes: 1 };
const symbol = (name: string, match_mode = 'exact_name') => ({
  qualified_name: 'billing.ts::' + name,
  file_path: 'billing.ts',
  match_mode,
});
const first = symbol('total');
const second = symbol('tax', 'verbatim');
const prefix = {
  unresolved_references: [{ reference: 'missing', reason: 'no_declaration' }],
  matched_paths: ['billing.ts'],
  impacted_communities: ['community'],
  impacted_processes: ['process'],
};
const matches = [{ ...first, calls: ['helper'] }, second];
const THOUSAND = Array.from({ length: 1000 }, (_, i) => symbol('s'.repeat(400) + i));
const suffix = {
  candidate_terms: [{ term: 'taxes' }],
  candidate_symbols: [symbol('taxes', 'lexical')],
};
const complete = { ...prefix, matched_symbols: matches, ...suffix };
const feature = { stage: 4, status: 'ok', mode: 'feature', tool: 'prepare_prd_input' };

// The offset is global, so the four references and impact entries occupy positions 0 to 3, the verified
// matches are 4 and 5, and the term and candidate are 6 and 7 (Codebase src/prd_input/page.rs).
function pages(script: string) {
  const page = (
    offset: number,
    next: number | null,
    lists: Record<string, unknown>,
    total = 8,
    count = 2,
  ) => ({
    ...feature,
    preparer_version: '1.4.0',
    prepared_at: 't',
    artifact_path: 'a',
    matched_symbol_count: count,
    total_count: total,
    offset,
    next_offset: next,
    truncated: next !== null,
    prd_context: {
      graph_stats: stats,
      unresolved_references: [],
      matched_paths: [],
      impacted_communities: [],
      impacted_processes: [],
      matched_symbols: [],
      candidate_terms: [],
      candidate_symbols: [],
      ...lists,
    },
  });
  const start = page(0, 4, prefix);
  const middle = page(4, 5, { matched_symbols: [first] });
  const end = page(5, null, { matched_symbols: [second], ...suffix });
  const changed = (fields: Record<string, unknown>) => [start, { ...middle, ...fields }];
  const whole = (fields: Record<string, unknown>) => [{ ...page(0, null, complete), ...fields }];
  const unpaged = [{ ...feature, matched_symbol_count: 2, prd_context: { graph_stats: stats, ...complete } }];
  switch (script) {
    case 'an older complete answer':
    case 'an unpaged answer on the new pin':
      return unpaged;
    case 'a failed analysis':
    case 'another analysis stage':
    case 'another analysis tool':
    case 'another graph':
      return [];
    case 'all entries on one page':
      return whole({});
    case 'three pages':
      return [start, middle, end];
    case 'only candidates left':
      return [start, page(4, 7, { matched_symbols: matches, candidate_terms: suffix.candidate_terms })];
    case 'no identities':
      return [page(0, null, { ...prefix, ...suffix }, 6, 0)];
    case 'an empty graph':
      return [page(0, null, {}, 0, 0)];
    case 'paths cut by a page':
      return [
        page(0, 2, { matched_paths: ['billing.ts', 'docs/'] }, 4, 1),
        page(2, null, { matched_paths: ['tax.ts'], matched_symbols: [first] }, 4, 1),
      ];
    case 'a path outside the repository':
      return whole({
        prd_context: { ...page(0, null, complete).prd_context, matched_paths: ['../billing.ts'] },
      });
    case 'a path that is not a text':
      return whole({
        prd_context: { ...page(0, null, complete).prd_context, matched_paths: [{ path: 'a' }] },
      });
    case 'another preparer':
      return whole({ preparer_version: '1.3.0' });
    case 'a missing cursor':
      return whole({ next_offset: undefined });
    case 'a missing list':
      return [page(0, null, { ...complete, matched_paths: undefined })];
    case 'an empty preparation time':
      return whole({ prepared_at: '' });
    case 'an empty artifact name':
      return whole({ artifact_path: '' });
    case 'a negative count':
      return whole({ matched_symbol_count: -1 });
    case 'a fractional offset':
      return whole({ offset: 0.5 });
    case 'a lexical identity':
      return [start, page(4, 5, { matched_symbols: [symbol('total', 'lexical')] })];
    case 'a changed match count':
      return changed({ matched_symbol_count: 1 });
    case 'a changed total':
      return changed({ total_count: 7 });
    case 'changed graph statistics':
      return [start, page(4, 5, { graph_stats: { ...stats, nodes: 8 }, matched_symbols: [first] })];
    case 'a different artifact':
      return changed({ artifact_path: 'b' });
    case 'a new preparation':
      return changed({ prepared_at: 'u' });
    case 'a repeated page':
      return [start, start];
    case 'a list that resumes too late':
      return [start, page(4, 5, { matched_paths: ['tax.ts'] })];
    case 'an unannounced continuation':
      return [{ ...start, truncated: false }];
    case 'a continuation without a cursor':
      return whole({ truncated: true });
    case 'a gap in the cursor':
      return [{ ...start, next_offset: 5 }];
    case 'no progress':
      return [page(0, 0, {})];
    case 'a continuation at the total':
      return [page(0, 8, complete)];
    case 'a page past the total':
      return [page(0, 8, complete, 7)];
    case 'a short last page':
      return whole({ total_count: 9 });
    case 'a long last page':
      return whole({ total_count: 7 });
    case 'missing declared matches':
      return [start, page(4, null, { matched_symbols: [first], impacted_processes: ['p', 'q', 'r'] })];
    case 'more matches than declared':
      return whole({ matched_symbol_count: 1 });
    case 'an extra identity after the count':
      return [start, middle, end].map((answer) => ({ ...answer, matched_symbol_count: 1 }));
    case 'premature terms':
      return [start, page(4, 5, { candidate_terms: suffix.candidate_terms })];
    case 'premature candidates':
      return [start, page(4, 5, { candidate_symbols: suffix.candidate_symbols })];
    case 'the same verified name twice':
      return [start, middle, page(5, null, { matched_symbols: [first], ...suffix })];
    case 'a thousand matches':
      return [
        page(0, 600, { matched_symbols: THOUSAND.slice(0, 600) }, 1000, 1000),
        page(600, null, { matched_symbols: THOUSAND.slice(600) }, 1000, 1000),
      ];
    default:
      throw Error('unknown grounding case ' + script);
  }
}

/** Drive the real stdio client. The answer script is finite, including for a server that repeats its cursor. */
export class GroundingPages {
  readonly version: string;
  private readonly replies: readonly unknown[];
  private calls = 0;

  constructor(private readonly script: string) {
    this.version = script === 'an older complete answer' ? '0.15.0' : PAGED_VERSION;
    this.replies = pages(script);
  }

  analysis(directory: string) {
    return {
      stage: this.script === 'another analysis stage' ? 4 : 3,
      tool: this.script === 'another analysis tool' ? 'index_codebase' : 'analyze_codebase',
      status: this.script === 'a failed analysis' ? 'error' : 'ok',
      graph_path: join(directory, this.script === 'another graph' ? 'other' : 'graph'),
    };
  }

  prepare(args: Record<string, unknown>, directory: string) {
    const offsets = { 'a thousand matches': [0, 600], 'paths cut by a page': [0, 2] }[this.script] ?? [
      0, 4, 5,
    ];
    assert.deepEqual(args, {
      feature_description: description,
      graph_path: join(directory, 'graph'),
      output_dir: directory,
      ...(this.version === PAGED_VERSION && { offset: offsets[this.calls] }),
    });
    assert.ok(this.calls < this.replies.length, 'unexpected page requested');
    return this.replies[this.calls++];
  }

  async check(graph: SandboxCodeGraph, repo: string, digest: unknown, outcome: string) {
    const reading = graph.grounding(repo, source, description);
    const read = {
      'two matches and a path': { matched_symbols: [first, second], matched_paths: ['billing.ts'] },
      'two matches': { matched_symbols: [first, second] },
      'a match and three paths': {
        matched_symbols: [first],
        matched_paths: ['billing.ts', 'docs/', 'tax.ts'],
      },
      'only a path': { matched_symbols: [], matched_paths: ['billing.ts'] },
      'no matches': { matched_symbols: [], matched_paths: [] },
      'a thousand matches': { matched_symbols: THOUSAND, matched_paths: [] },
    }[outcome];
    if (read) {
      assert.deepEqual(await reading, {
        ...source,
        producer: { version: this.version, binary_sha256: digest },
        graph_stats: stats,
        ...read,
      });
    } else {
      const tool = outcome === 'invalid graph' ? 'analyze_codebase' : 'prepare_prd_input';
      await assert.rejects(reading, { message: 'CODE_GRAPH_INVALID', cause: tool + ': ' + outcome });
    }
    assert.equal(this.calls, this.replies.length);
  }
}
