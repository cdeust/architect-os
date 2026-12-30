import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { defineGrounding } from '@architect-os/contracts';
import { ARCHITECTURE_DIR, Reader } from './architecture-files.js';
import { NO_FACTS } from './view-facts.js';

// docs/diagrams/architecture/example.json: the real run the view of the three repositories takes its example from
// (journal §447). It holds the intent the developer approved, and what Codebase answered, byte for byte as the host
// passed it to Spec. Both are held to the digest that the job of the run printed: a changed word or number is refused.

export const EXAMPLE_FILE = join(ARCHITECTURE_DIR, 'example.json');

export interface Example {
  /** The pull request that proposed the intent. */
  pull: number;
  /** The pull request that delivered the change to main. */
  delivered: number;
  /** What the intent asks for, in words a reader who does not know the code understands. */
  asks: string;
  /** What a reader is told of the run: which one it is, and how it ended. */
  says: string[];
  /** The intent, as the developer approved it. */
  intent: string;
  nodes: number;
  links: number;
  /** The declarations Codebase found for this intent: the name of each, and the file that holds it. */
  found: { name: string; file: string }[];
  /** The digest of the whole answer, which the host checks at each later stage. */
  seal: string;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const RUN = /^https:\/\/github\.com\/cdeust\/architect-os\/actions\/runs\/\d+$/;

/** The run, read against its contract and its two digests; every refusal goes to `reasons`. */
export function readExample(value: unknown, reasons: string[]): Example {
  const r = new Reader('example.json', reasons);
  const o = r.object(value, 'the example', {
    required: [
      'pull',
      'delivered',
      'run',
      'asks',
      'says',
      'intent',
      'intent_sha256',
      'grounding',
      'grounding_sha256',
    ],
  });
  if (!RUN.test(r.label(o['run'], 'run'))) r.fail('run is not the address of a run of architect-os');
  const intent = String(o['intent']);
  if (sha256(intent) !== o['intent_sha256']) r.fail('intent is not the text its digest names');
  const packet = defineGrounding.safeParse(o['grounding']);
  if (!packet.success) r.fail('grounding is not an answer of Codebase the contract accepts');
  const seal = sha256(JSON.stringify(packet.data ?? null));
  if (packet.success && seal !== o['grounding_sha256'])
    r.fail('grounding is not the answer its digest names');
  const pull = r.integer(o['pull'], 'pull', 1);
  const delivered = r.integer(o['delivered'], 'delivered', 1);
  const numbers = { intent: String(pull), delivered: String(delivered) };
  const written = new Reader('example.json', reasons, NO_FACTS.and(numbers));
  return {
    pull,
    delivered,
    asks: written.string(o['asks'], 'asks'),
    says: written.strings(o['says'], 'says'),
    intent,
    nodes: packet.data?.graph_stats.nodes ?? 0,
    links: packet.data?.graph_stats.edges ?? 0,
    found: (packet.data?.matched_symbols ?? []).map((s) => ({
      name: s.qualified_name.replace(/^.*(?:::|[.#])/, ''),
      file: basename(s.file_path),
    })),
    seal,
  };
}
