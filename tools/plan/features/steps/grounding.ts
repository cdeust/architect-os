import assert from 'node:assert/strict';
import { Given, Then } from '@cucumber/cucumber';
import { defineGrounding, GROUNDING_BYTES } from '@architect-os/contracts';
import { withCited, type CitedReferences } from '../../src/domain/grounding.js';

/** What the receipt keeps of the references a request cites (tools/plan/src/domain/grounding.ts). */

interface World {
  state: Record<string, unknown>;
}
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
const words = (text: string): string[] => text.split(' ').filter((word) => word !== '');

const FULL = { reference: 'f'.repeat(100), reason: 'no_declaration' };
/** Each answer by its short name; any other word is a reference named after its reason. */
const ANSWERS: Record<string, { reference: string; reason: string }> = {
  full: FULL,
  over: { ...FULL, reference: `${FULL.reference}f` },
  control: { reference: 'a\u200bb', reason: 'no_path' },
  long: { reference: 'l'.repeat(385), reason: 'no_path' },
  unheard: { reference: 'unheard', reason: 'moved_away' },
};
const answerOf = (word: string) => ANSWERS[word] ?? { reference: word, reason: word };
const WIDE = 'w'.repeat(60);
/** What the receipt has room for in every case: one path, one reason, and the answer `full` to its last byte. */
const ROOM = ['docs/', answerOf('no_path'), FULL].reduce((sum, answer) => sum + bytes(answer) + 1, 0);

/** The declarations of a graph, as long as it takes to leave that room. */
function declaredFor(total: number) {
  const symbol = (index: number) => ({
    qualified_name: `${index}:`,
    file_path: 'src/a.ts',
    match_mode: 'exact_name' as const,
  });
  const declared = {
    commit: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    producer: { version: '0.17.0', binary_sha256: 'c'.repeat(64) },
    graph_stats: { nodes: 2, edges: 1, communities: 1, processes: 0 },
    matched_symbols: Array.from({ length: 24 }, (_, index) => symbol(index)),
  };
  const empty = { matched_paths: [], unresolved_references: [], omitted_references: total };
  let left = GROUNDING_BYTES - ROOM - bytes({ ...declared, ...empty });
  for (const held of declared.matched_symbols) {
    const add = Math.min(300, left);
    held.qualified_name += 'x'.repeat(add);
    left -= add;
  }
  assert.equal(left, 0);
  return declared;
}

Given(
  'a request whose references give the paths {string} and the reasons {string}',
  function (this: World, paths: string, reasons: string) {
    const cited: CitedReferences = {
      paths: words(paths).map((word) => (word === 'wide' ? WIDE : word)),
      unresolved: words(reasons).map(answerOf),
    };
    const declared = declaredFor(cited.paths.length + cited.unresolved.length);
    this.state['receipt'] = { declared, packet: withCited(declared, cited) };
  },
);
Then(
  'the receipt holds the paths {string} and the reasons {string}, and counts {int} left out',
  function (this: World, paths: string, reasons: string, omitted: number) {
    const { declared, packet } = this.state['receipt'] as { declared: object; packet: unknown };
    assert.deepEqual(packet, {
      ...declared,
      matched_paths: words(paths).map((word) => (word === 'wide' ? WIDE : word)),
      unresolved_references: words(reasons).map(answerOf),
      ...(omitted > 0 && { omitted_references: omitted }),
    });
    // The packet is the one Spec reads, its keys in the order the receipt hashes.
    assert.equal(JSON.stringify(defineGrounding.parse(packet)), JSON.stringify(packet));
  },
);
