// Which of several quotes one text holds, in one pass over the text, whatever their number (journal 427). A session
// writes the quotes, and the text is a line of a file it chose: looking each quote up on its own costs the length of
// the line as many times as there are quotes.
// The automaton is that of Aho and Corasick, "Efficient string matching: an aid to bibliographic search",
// Communications of the ACM 18(6), 1975, doi:10.1145/360825.360855: a trie of the quotes, and for each node the node
// of the longest suffix of its text that is in the trie. Reading a unit moves one edge down, after as many moves to a
// shorter suffix as there were edges down before: the work is linear in the length of the text and of the quotes.

interface Node {
  readonly parent: number;
  /** The UTF-16 unit that leads to it, and how many lead to it from the root. */
  readonly unit: number;
  readonly depth: number;
}

export interface QuoteSearch {
  /** The next piece of the text. */
  push(text: string): void;
  /** For each quote, in order, whether the text pushed so far holds it; it always holds the empty quote. */
  found(): boolean[];
}

export function quoteSearch(quotes: readonly string[]): QuoteSearch {
  const nodes: Node[] = [{ parent: 0, unit: 0, depth: 0 }];
  // One table for every edge: a node takes no table of its own, and a unit is less than 0x10000.
  const edges = new Map<number, number>();
  const edge = (node: number, unit: number) => {
    const first = node * 0x10000;
    // Stryker disable next-line ArithmeticOperator: équivalent: une unité est inférieure à 0x10000, la soustraire distingue les mêmes couples que l'ajouter
    return first + unit;
  };
  const ends = quotes.map((quote) => {
    let node = 0;
    for (let at = 0; at < quote.length; at++) {
      const unit = quote.charCodeAt(at);
      const known = edges.get(edge(node, unit));
      if (known === undefined) {
        edges.set(edge(node, unit), nodes.length);
        nodes.push({ parent: node, unit, depth: nodes[node]!.depth + 1 });
      }
      node = known ?? nodes.length - 1;
    }
    return node;
  });
  const shorter = nodes.map(() => 0);
  const next = (from: number, unit: number): number => {
    for (let node = from; ; node = shorter[node]!) {
      const to = edges.get(edge(node, unit));
      if (to !== undefined) return to;
      if (node === 0) return 0;
    }
  };
  // The suffix of a node is less deep than the node: from the least deep, each one is known before it is read.
  const byDepth = [...nodes.keys()].sort((one, other) => nodes[one]!.depth - nodes[other]!.depth);
  for (const node of byDepth) {
    const { parent, unit, depth } = nodes[node]!;
    if (depth > 1) shorter[node] = next(shorter[parent]!, unit);
  }
  const seen = nodes.map(({ depth }) => depth === 0);
  let node = 0;
  return {
    push(text) {
      for (let at = 0; at < text.length; at++) {
        node = next(node, text.charCodeAt(at));
        seen[node] = true;
      }
    },
    found() {
      // The text that reached a node also holds each of its suffixes: told from the deepest.
      for (const node of byDepth.toReversed()) if (seen[node]) seen[shorter[node]!] = true;
      return ends.map((end) => seen[end]!);
    },
  };
}
