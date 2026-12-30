import { join } from 'node:path';
import { completeReviewTree, reviewFolder } from '@architect-os/contracts';
import { ARCHITECTURE_DIR, Reader, type Sources } from './architecture-files.js';
import { readExample, type Example } from './example-run.js';
import { heldToken, profileFile } from './reach.js';
import { capital, inWords, placeDefect, readFacts } from './view-facts.js';

// docs/diagrams/architecture/three-repositories.json read against its schema (journal §409): the words of the view that
// shows one request crossing architect-os, Spec and Codebase, station by station. What the code or the run already says
// is not in the file (journal §447): the models that plan, the relaunches and the repairs are facts of facts.json; the
// size of the graph, the seal and what Codebase found come from the run of example.json; the files of the merges are
// held to the contract that reads them; and each station names the symbols that do what it says.

export const TOGETHER_FILE = join(ARCHITECTURE_DIR, 'three-repositories.json');
const NAME = 'three-repositories.json';

export interface Station {
  tag: string;
  title: string;
  stop: string;
  paths: string[];
}

export interface Together {
  kicker: string;
  title: string[];
  lead: string[];
  desc: string;
  rail: string;
  intent: Station & { lines: { text: string; cited: string | undefined }[] };
  codebase: Station & {
    graph: { seed: number; dots: number; caption: string };
    finds: { from: string; name: string; file: string }[];
    unclear: { from: string; answer: string };
    seal: { text: string; digest: string };
  };
  spec: Station & {
    ask: string;
    reply: string;
    calls: string;
    models: { name: string; does: string }[];
    pages: { name: string; lines: string[] }[];
    notes: string[];
  };
  approve: Station & { merges: { name: string; files: string[] }[]; next: string };
  build: Station & {
    rooms: { name: string; lines: string[]; holds: string }[];
    back: string;
    key: string;
    hosted: string;
  };
  github: Station & {
    steps: { name: string; under: string | undefined; person: boolean }[];
  };
  seal: string;
  example: string[];
}

type Json = Record<string, unknown>;

export const STATIONS = ['intent', 'codebase', 'spec', 'approve', 'build', 'github'] as const;
export type StationName = (typeof STATIONS)[number];

/**
 * The file and the run it takes its example from, both parsed, and the files of the tree its stations name, read from
 * `sources`; every refusal goes to `reasons`, prefixed with the file.
 */
export function readTogether(
  value: unknown,
  example: unknown,
  sources: Sources,
  reasons: string[],
): Together {
  const run = readExample(example, reasons);
  // The words the view counts itself: the repositories it names, the merges it draws and the files they hold.
  const given = Object(value) as { kicker?: unknown; approve?: { merges?: { files?: unknown[] }[] } };
  const drawn = given.approve?.merges ?? [];
  const facts = readFacts(sources.facts, sources, reasons).and({
    nodes: run.nodes.toLocaleString('en-US'),
    links: run.links.toLocaleString('en-US'),
    found: String(run.found.length),
    repositories: inWords(String(given.kicker).split(' + ').length),
    merges: inWords(drawn.length),
    Merges: capital(inWords(drawn.length)),
    files: inWords(drawn.reduce((sum, m) => sum + (m.files?.length ?? 0), 0)),
  });
  return new TogetherReader(new Reader(NAME, reasons, facts), run, sources).read(value);
}

class TogetherReader {
  constructor(
    private readonly r: Reader,
    private readonly run: Example,
    private readonly sources: Sources,
  ) {}

  read(value: unknown): Together {
    const root = this.r.object(value, 'the view', {
      required: ['kicker', 'title', 'lead', 'desc', 'rail', ...STATIONS, 'seal'],
    });
    return {
      kicker: this.text(root, 'kicker', 'the view'),
      title: this.texts(root, 'title', 'the view', 2),
      lead: this.texts(root, 'lead', 'the view', 2),
      desc: this.text(root, 'desc', 'the view'),
      rail: this.text(root, 'rail', 'the view'),
      intent: this.intent(root),
      codebase: this.codebase(root),
      spec: this.spec(root),
      approve: this.approve(root),
      build: this.build(root),
      github: this.github(root),
      seal: this.text(root, 'seal', 'the view'),
      example: this.run.says,
    };
  }

  private text(o: Json, key: string, where: string): string {
    return this.r.string(o[key], `${where}.${key}`);
  }

  /** The list `key` of `o`: as many items as the drawing has places. */
  private items(o: Json, key: string, where: string, count: number): unknown[] {
    const list = this.r.list(o[key], `${where}.${key}`);
    if (list.length !== count)
      this.r.fail(`${where}.${key} holds ${list.length} items, the view draws ${count}`);
    return list;
  }

  private texts(o: Json, key: string, where: string, count: number): string[] {
    return this.items(o, key, where, count).map((item, i) => this.r.string(item, `${where}.${key}[${i}]`));
  }

  /** The list `key` of `o`, each item an object of these keys read by `read` with the place it holds. */
  private objects<T>(
    [o, key, where]: [Json, string, string],
    count: number,
    keys: { required: string[]; optional?: string[] },
    read: (item: Json, at: string) => T,
  ): T[] {
    return this.items(o, key, where, count).map((item, i) => {
      const at = `${where}.${key}[${i}]`;
      return read(this.r.object(item, at, keys), at);
    });
  }

  /** What every station holds, and the object of the one named: each names a symbol that does what it says. */
  private station(root: Json, name: string, keys: string[]): [Json, Station] {
    const o = this.r.object(root[name], name, { required: ['tag', 'title', 'stop', 'paths', ...keys] });
    const paths = this.r.strings(o['paths'], `${name}.paths`);
    if (!paths.some((path) => path.includes('#'))) this.r.fail(`${name} names no symbol, as path#symbol`);
    for (const path of paths) {
      const defect = placeDefect(path, this.sources);
      if (defect !== undefined) this.r.fail(`${name} ${defect}`);
    }
    const said = (key: string) => this.text(o, key, name);
    return [o, { tag: said('tag'), title: said('title'), stop: said('stop'), paths }];
  }

  private intent(root: Json): Together['intent'] {
    const [o, head] = this.station(root, 'intent', ['lines']);
    const keys = { required: ['text'], optional: ['cited'] };
    const lines = this.objects([o, 'lines', 'intent'], 3, keys, (line, at) => {
      const cited = line['cited'] === undefined ? undefined : this.text(line, 'cited', at);
      if (cited !== undefined && !this.run.intent.includes(cited))
        this.r.fail(`${at} cites ${cited}, which the intent of the run does not write`);
      return { text: this.text(line, 'text', at), cited };
    });
    return { ...head, lines };
  }

  /** The file a name was found in: what Codebase answered in the run, never a typed one. */
  private fileOf(name: string): string {
    const found = this.run.found.find((f) => f.name === name);
    if (!found) this.r.fail(`codebase.finds names ${name}, which Codebase did not find in the run`);
    return found?.file ?? '';
  }

  private codebase(root: Json): Together['codebase'] {
    const [o, head] = this.station(root, 'codebase', ['graph', 'finds', 'unclear', 'seal']);
    const graph = this.r.object(o['graph'], 'codebase.graph', { required: ['seed', 'dots', 'caption'] });
    const unclear = this.r.object(o['unclear'], 'codebase.unclear', { required: ['from', 'answer'] });
    return {
      ...head,
      graph: {
        seed: this.r.integer(graph['seed'], 'codebase.graph.seed', 1),
        dots: this.r.integer(graph['dots'], 'codebase.graph.dots', 1),
        caption: this.text(graph, 'caption', 'codebase.graph'),
      },
      finds: this.objects([o, 'finds', 'codebase'], 2, { required: ['from', 'name'] }, (f, at) => {
        const name = this.text(f, 'name', at);
        return { from: this.text(f, 'from', at), name, file: this.fileOf(name) };
      }),
      unclear: {
        from: this.text(unclear, 'from', 'codebase.unclear'),
        answer: this.text(unclear, 'answer', 'codebase.unclear'),
      },
      seal: { text: this.text(o, 'seal', 'codebase'), digest: this.run.seal.slice(0, 12) },
    };
  }

  private spec(root: Json): Together['spec'] {
    const [o, head] = this.station(root, 'spec', ['ask', 'reply', 'calls', 'models', 'pages', 'notes']);
    return {
      ...head,
      ask: this.text(o, 'ask', 'spec'),
      reply: this.text(o, 'reply', 'spec'),
      calls: this.text(o, 'calls', 'spec'),
      models: this.objects([o, 'models', 'spec'], 3, { required: ['name', 'does'] }, (m, at) => ({
        name: this.text(m, 'name', at),
        does: this.text(m, 'does', at),
      })),
      pages: this.objects([o, 'pages', 'spec'], 2, { required: ['name', 'lines'] }, (p, at) => ({
        name: this.text(p, 'name', at),
        lines: this.texts(p, 'lines', at, 3),
      })),
      notes: this.texts(o, 'notes', 'spec', 2),
    };
  }

  private approve(root: Json): Together['approve'] {
    const [o, head] = this.station(root, 'approve', ['merges', 'next']);
    const keys = { required: ['name', 'files'] };
    const merges = this.objects([o, 'merges', 'approve'], 3, keys, (m, at) => ({
      name: this.text(m, 'name', at),
      files: this.r.strings(m['files'], `${at}.files`),
    }));
    // The contract that reads a stage folder accepts the files of each merge with those before it, and no other list.
    merges.forEach((_, i) => {
      const files = merges.slice(0, i + 1).flatMap((m) => m.files);
      const tree = files.map((file) => ({ path: `${reviewFolder('x')}/${file}`, mode: '100644', size: 1 }));
      if (!completeReviewTree(tree))
        this.r.fail(`approve.merges[${i}] holds files the contract of a stage folder refuses`);
    });
    return { ...head, merges, next: this.text(o, 'next', 'approve') };
  }

  /** The token of a room, read from its profile: what a session holds is never typed. */
  private held(profile: string): string {
    const token = heldToken(this.sources.readText(profileFile(profile)));
    if (token === undefined)
      this.r.fail(`build names the profile ${profile}, whose file this reader cannot read`);
    return token ?? '';
  }

  private build(root: Json): Together['build'] {
    const [o, head] = this.station(root, 'build', ['rooms', 'back', 'key', 'hosted']);
    const keys = { required: ['name', 'lines', 'profile'] };
    return {
      ...head,
      rooms: this.objects([o, 'rooms', 'build'], 3, keys, (room, at) => ({
        name: this.text(room, 'name', at),
        lines: this.texts(room, 'lines', at, 2),
        holds: this.held(this.text(room, 'profile', at)),
      })),
      back: this.text(o, 'back', 'build'),
      key: this.text(o, 'key', 'build'),
      hosted: this.text(o, 'hosted', 'build'),
    };
  }

  private github(root: Json): Together['github'] {
    const [o, head] = this.station(root, 'github', ['steps']);
    const keys = { required: ['name'], optional: ['under', 'person'] };
    const steps = this.objects([o, 'steps', 'github'], 6, keys, (s, at) => ({
      name: this.text(s, 'name', at),
      under: s['under'] === undefined ? undefined : this.text(s, 'under', at),
      person: s['person'] !== undefined && this.r.oneOf(s['person'], `${at}.person`, ['yes']) === 'yes',
    }));
    return { ...head, steps };
  }
}
