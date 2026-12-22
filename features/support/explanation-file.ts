import { ID, PAGE, Reader, movingFacts, type Sources } from './architecture-reader.js';

// docs/diagrams/architecture/explain/<id>.json: one question about how architect-os works, answered by a few cards read
// from top to bottom (journal §410). A card makes one claim and shows its mechanism in parts of a closed list: a flow
// from one holder to the next, rows from a name to what it does, a track of points, sheets, a text. What a file of the
// tree already says is not typed here: a profile gives its hop, its other hosts and its token; a ruleset its required
// checks. What is typed is held to the tree by its name: a job is a job of its
// workflow, a command a case of its file in its order, a script a script of package.json, a path a path of the tree.

export const ZONES = ['operator', 'host', 'sandbox', 'github', 'provider', 'repository'] as const;
export type Zone = (typeof ZONES)[number];
export const PARTS = ['flow', 'rows', 'track', 'sheets', 'text', 'required'] as const;

/** One holder of a flow. A holder drawn as a sealed room names the sandbox profile it runs under. */
export interface FlowNode {
  name: string;
  lines: string[];
  holds: string;
  sealed: boolean;
}
export type RowKind = 'words' | 'command' | 'job' | 'script' | 'profile';
export interface Row {
  kind: RowKind;
  from: string;
  to: string;
  under: string;
  /** What the row holds, at its right end; empty when the row says none. */
  holds: string;
}
export type Part =
  | { kind: 'flow'; nodes: FlowNode[]; go: string; back: string }
  | { kind: 'rows'; rows: Row[] }
  | { kind: 'track'; points: { name: string; under: string; person: boolean }[] }
  | { kind: 'sheets'; sheets: { name: string; lines: string[] }[] }
  | { kind: 'text'; text: string; strong: boolean }
  | { kind: 'required'; checks: string[] };

export interface Card {
  id: string;
  zone: Zone;
  tag: string;
  title: string;
  parts: Part[];
  /** What stops the way this card shows; empty when nothing does. */
  stop: string;
  paths: string[];
}
export interface Explanation {
  id: string;
  number: number;
  title: string[];
  question: string;
  cards: Card[];
  footer: string;
}

const CARDS = { least: 2, most: 8 };

/** The labels of the `case '<label>':` of a file, in their order. */
export function caseLabels(text: string): string[] {
  return [...text.matchAll(/^\s*case '([a-z][a-z0-9-]*)':/gm)].map((m) => m[1]!);
}

/** The keys of the jobs of a workflow file: the keys two spaces in under `jobs:`, read without a YAML parser. */
export function jobKeys(text: string): string[] {
  const keys: string[] = [];
  let inJobs = false;
  for (const line of text.split('\n')) {
    if (/^jobs:\s*$/.test(line)) inJobs = true;
    else if (/^\S/.test(line)) inJobs = false;
    else if (inJobs) {
      const key = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line);
      if (key) keys.push(key[1]!);
    }
  }
  return keys;
}

const HOPS = new Map([
  ['${authProxyPort}', 'host proxy'],
  ['${brokerPort}', 'broker'],
  ['${callbackPort}', 'gateway'],
]);
const TOKENS = new Map([
  ['${sessionToken}', 'session token'],
  ['${taskToken}', 'task token'],
]);
const LOOPBACK = '127.0.0.1:';
const NO_TOKEN = 'no token';

/** Whether a host of a network list is a port of this machine. */
export const isLoopback = (domain: string) => domain.startsWith(LOOPBACK);
/** What a loopback address of a network list reaches; undefined for a port this reader does not know. */
export const hopOf = (domain: string) => HOPS.get(domain.slice(LOOPBACK.length));
/** The token a value of an environment carries; undefined for any other value. */
export const tokenOf = (value: unknown) => TOKENS.get(String(value));

export interface Reach {
  /** What the session reaches on the loopback of the host; `nothing` when its network list is empty. */
  hop: string;
  /** The hosts of the internet its network list holds. */
  hosts: string[];
  /** The token its environment holds in place of a key. */
  token: string;
}

/**
 * What a profile of packages/sandbox/profiles gives a session, read from its network list and its environment;
 * undefined when it says something this reader does not know, so a new port or a new token is never drawn as nothing.
 */
export function profileReach(text: string | undefined): Reach | undefined {
  let profile: {
    srt?: { network?: { allowedDomains?: unknown } };
    env?: { set?: Record<string, unknown> };
  };
  try {
    profile = JSON.parse(text ?? '') as typeof profile;
  } catch {
    return undefined;
  }
  const domains = profile.srt?.network?.allowedDomains;
  if (!Array.isArray(domains) || domains.some((d) => typeof d !== 'string')) return undefined;
  const all = domains as string[];
  const ports = all.filter(isLoopback).map(hopOf);
  const hosts = all.filter((d) => !isLoopback(d));
  const key = profile.env?.set?.['ANTHROPIC_API_KEY'];
  const token = key === undefined ? NO_TOKEN : tokenOf(key);
  if (ports.length > 1 || ports.includes(undefined) || token === undefined) return undefined;
  return { hop: ports[0] ?? (hosts.length === 0 ? 'nothing' : 'no host process'), hosts, token };
}

/** What a sealed room holds, in the words of its pill; undefined when its profile cannot be read. */
export function heldToken(profile: string | undefined): string | undefined {
  const reach = profileReach(profile);
  return reach && (reach.token === NO_TOKEN ? NO_TOKEN : 'one token');
}

/** The hosts of the internet a session reaches, counted: their names stay in the view of the profiles, which lists them. */
const outside = (hosts: number) => (hosts === 0 ? '' : `${hosts} internet host${hosts === 1 ? '' : 's'}`);

/** The contexts a ruleset of GitHub requires, in its order. */
export function requiredContexts(text: string | undefined): string[] | undefined {
  try {
    const ruleset = JSON.parse(text ?? '') as {
      rules?: { type?: string; parameters?: { required_status_checks?: { context?: string }[] } }[];
    };
    const rule = ruleset.rules?.find((r) => r.type === 'required_status_checks');
    return rule?.parameters?.required_status_checks?.map((c) => String(c.context));
  } catch {
    return undefined;
  }
}

export const profileFile = (name: string) => `packages/sandbox/profiles/${name}.json`;

/** The reader of one explanation file: its refusals, and the files of the tree its names are held to. */
class ExplanationReader {
  /** The commands the rows name, in their order, each with its card. */
  readonly commands: { card: string; command: string }[] = [];

  constructor(
    readonly r: Reader,
    private readonly sources: Sources,
    private readonly scripts: ReadonlySet<string>,
  ) {}

  private optional(value: unknown, where: string): string {
    return value === undefined ? '' : this.r.string(value, where);
  }

  private lines(value: unknown, where: string, most: number): string[] {
    const lines = this.r.strings(value ?? [], where);
    if (lines.length > most) this.r.fail(`${where} holds more than ${most} lines`);
    return lines;
  }

  private reach(name: string, card: string): Reach {
    const reach = profileReach(this.sources.readText(profileFile(name)));
    if (!reach) this.r.fail(`card ${card} names the profile ${name}, whose file this reader cannot read`);
    return reach ?? { hop: '', hosts: [], token: '' };
  }

  private held(name: string, card: string): string {
    this.reach(name, card);
    return heldToken(this.sources.readText(profileFile(name))) ?? '';
  }

  private node(value: unknown, where: string, card: string): FlowNode {
    const o = this.r.object(value, where, { required: ['name'], optional: ['lines', 'holds', 'profile'] });
    const sealed = o['profile'] !== undefined;
    if (sealed && o['holds'] !== undefined)
      this.r.fail(`${where} types holds, which the file of its profile says`);
    const held = sealed ? this.held(this.r.string(o['profile'], `${where}.profile`), card) : undefined;
    return {
      name: this.r.string(o['name'], `${where}.name`),
      lines: this.lines(o['lines'], `${where}.lines`, 2),
      holds: held ?? this.optional(o['holds'], `${where}.holds`),
      sealed,
    };
  }

  private job(value: unknown, where: string, card: string): string {
    const o = this.r.object(value, where, { required: ['workflow', 'name'] });
    const workflow = this.r.string(o['workflow'], `${where}.workflow`);
    const name = this.r.string(o['name'], `${where}.name`);
    if (!jobKeys(this.sources.readText(workflow) ?? '').includes(name))
      this.r.fail(`card ${card} names the job ${name}, which is no job of ${workflow}`);
    return name;
  }

  private row(value: unknown, where: string, card: string): Row {
    const kinds = ['from', 'command', 'job', 'script', 'profile'] as const;
    const o = this.r.object(value, where, { required: [], optional: [...kinds, 'to', 'under', 'holds'] });
    const named = kinds.filter((k) => o[k] !== undefined);
    if (named.length !== 1) this.r.fail(`${where} names one of ${kinds.join(', ')}, and only one`);
    const kind = named[0] ?? 'from';
    if (kind === 'profile') {
      const from = this.r.string(o['profile'], `${where}.profile`);
      for (const key of ['to', 'under', 'holds'])
        if (o[key] !== undefined) this.r.fail(`${where} types ${key}, which the file of its profile says`);
      const reach = this.reach(from, card);
      return { kind, from, to: reach.hop, under: outside(reach.hosts.length), holds: reach.token };
    }
    const from =
      kind === 'job' ? this.job(o['job'], `${where}.job`, card) : this.r.string(o[kind], `${where}.${kind}`);
    if (kind === 'command') this.commands.push({ card, command: from });
    if (kind === 'script' && !this.scripts.has(from))
      this.r.fail(`card ${card} names the script ${from}, which is no script of package.json`);
    return {
      kind: kind === 'from' ? 'words' : kind,
      from,
      to: this.r.string(o['to'], `${where}.to`),
      under: this.optional(o['under'], `${where}.under`),
      holds: this.optional(o['holds'], `${where}.holds`),
    };
  }

  private point(value: unknown, where: string) {
    const o = this.r.object(value, where, { required: ['name'], optional: ['under', 'person'] });
    if (o['person'] !== undefined && o['person'] !== true) this.r.fail(`${where}.person is not true`);
    return {
      name: this.r.string(o['name'], `${where}.name`),
      under: this.optional(o['under'], `${where}.under`),
      person: o['person'] === true,
    };
  }

  private some<T>(
    value: unknown,
    where: string,
    least: number,
    most: number,
    read: (v: unknown, w: string) => T,
  ) {
    const items = this.r.list(value, where);
    if (items.length < least || items.length > most) this.r.fail(`${where} holds ${least} to ${most} items`);
    return items.map((item, i) => read(item, `${where}[${i}]`));
  }

  private part(value: unknown, where: string, card: string): Part {
    const keys = ['nodes', 'go', 'back', 'rows', 'points', 'sheets', 'text', 'strong', 'ruleset'];
    const any = this.r.object(value, where, { required: ['kind'], optional: keys });
    const kind = this.r.oneOf(any['kind'], `${where}.kind`, PARTS);
    const only = (required: string[], optional: string[] = []) =>
      this.r.object(value, where, { required: ['kind', ...required], optional });
    switch (kind) {
      case 'flow': {
        const o = only(['nodes'], ['go', 'back']);
        const nodes = this.some(o['nodes'], `${where}.nodes`, 2, 3, (v, w) => this.node(v, w, card));
        const [go, back] = [this.optional(o['go'], `${where}.go`), this.optional(o['back'], `${where}.back`)];
        if (nodes.length !== 2 && go + back !== '') this.r.fail(`${where} labels a flow of three holders`);
        return { kind, nodes, go, back };
      }
      case 'rows':
        return {
          kind,
          rows: this.some(only(['rows'])['rows'], `${where}.rows`, 1, 8, (v, w) => this.row(v, w, card)),
        };
      case 'track':
        return {
          kind,
          points: this.some(only(['points'])['points'], `${where}.points`, 2, 6, (v, w) => this.point(v, w)),
        };
      case 'sheets':
        return {
          kind,
          sheets: this.some(only(['sheets'])['sheets'], `${where}.sheets`, 1, 2, (v, w) => {
            const o = this.r.object(v, w, { required: ['name', 'lines'] });
            return {
              name: this.r.string(o['name'], `${w}.name`),
              lines: this.lines(o['lines'], `${w}.lines`, 6),
            };
          }),
        };
      case 'required': {
        const ruleset = this.r.string(only(['ruleset'])['ruleset'], `${where}.ruleset`);
        const checks = requiredContexts(this.sources.readText(ruleset));
        if (!checks?.length) this.r.fail(`card ${card} reads no required check from ${ruleset}`);
        return { kind, checks: checks ?? [] };
      }
      case 'text': {
        const o = only(['text'], ['strong']);
        if (o['strong'] !== undefined && o['strong'] !== true) this.r.fail(`${where}.strong is not true`);
        return { kind, text: this.r.string(o['text'], `${where}.text`), strong: o['strong'] === true };
      }
    }
  }

  card(value: unknown, where: string): Card {
    const o = this.r.object(value, where, {
      required: ['id', 'zone', 'tag', 'title', 'parts', 'paths'],
      optional: ['stop'],
    });
    const id = this.r.string(o['id'], `${where}.id`);
    if (!ID.test(id)) this.r.fail(`${where}.id "${id}" is not an identifier`);
    const paths = this.r.strings(o['paths'], `${where}.paths`);
    if (paths.length === 0) this.r.fail(`card ${id} names no path of the code it draws`);
    for (const path of paths)
      if (this.sources.kindOf(path.replace(/\/$/, '')) === undefined)
        this.r.fail(`card ${id} names ${path}, which the tree does not hold`);
    return {
      id,
      zone: this.r.oneOf(o['zone'], `${where}.zone`, ZONES),
      tag: this.r.string(o['tag'], `${where}.tag`),
      title: this.r.string(o['title'], `${where}.title`),
      parts: this.some(o['parts'], `${where}.parts`, 1, 5, (v, w) => this.part(v, w, id)),
      stop: this.optional(o['stop'], `${where}.stop`),
      paths,
    };
  }

  /** Holds the commands of the rows to the cases of `file`, in their order. */
  order(file: string): void {
    const cases = caseLabels(this.sources.readText(file) ?? '');
    let at = -1;
    for (const { card, command } of this.commands) {
      const index = cases.indexOf(command, at + 1);
      if (!cases.includes(command)) this.r.fail(`card ${card} runs ${command}, which is no case of ${file}`);
      else if (index === -1)
        this.r.fail(`card ${card} runs ${command}, out of the order of the cases of ${file}`);
      else at = index;
    }
  }
}

/** The words a part draws, in the order a reader meets them. */
export function wordsOfPart(p: Part): string[] {
  switch (p.kind) {
    case 'flow':
      return [...p.nodes.flatMap((n) => [n.name, ...n.lines, n.holds]), p.go, p.back];
    case 'rows':
      return p.rows.flatMap((r) => [r.from, r.to, r.under, r.holds]);
    case 'track':
      return p.points.flatMap((x) => [x.name, x.under]);
    case 'sheets':
      return p.sheets.flatMap((s) => [s.name, ...s.lines]);
    case 'text':
      return [p.text];
    case 'required':
      return p.checks;
  }
}

/** Every word an explanation draws, for the checks that read them all. */
export const wordsOf = (e: Explanation): string[] =>
  [
    ...e.title,
    e.question,
    ...e.cards.flatMap((c) => [c.tag, c.title, ...c.parts.flatMap(wordsOfPart), c.stop]),
    e.footer,
  ].filter((w) => w !== '');

/** One explanation, from its file; the reasons it is refused for go to `reasons`. */
export function readExplanation(
  name: string,
  value: unknown,
  scripts: ReadonlySet<string>,
  sources: Sources,
  reasons: string[],
): Explanation | undefined {
  const file = `explain/${name}`;
  const r = new Reader(file, reasons);
  const id = name.replace(/\.json$/, '');
  if (!name.endsWith('.json') || !ID.test(id)) {
    reasons.push(`${file}: the name of an explanation file is <identifier>.json`);
    return undefined;
  }
  if (typeof value === 'string') {
    r.fail('is not JSON');
    return undefined;
  }
  const o = r.object(value, 'the explanation', {
    required: ['number', 'title', 'question', 'cards', 'footer'],
    optional: ['commandsFrom'],
  });
  const reader = new ExplanationReader(r, sources, scripts);
  const cards = r.list(o['cards'], 'cards').map((c, i) => reader.card(c, `cards[${i}]`));
  if (cards.length < CARDS.least || cards.length > CARDS.most)
    r.fail(`cards holds ${CARDS.least} to ${CARDS.most} cards`);
  const ids = cards.map((c) => c.id);
  for (const cid of new Set(ids))
    if (ids.filter((x) => x === cid).length > 1) r.fail(`the card ${cid} is named twice`);
  if (o['commandsFrom'] !== undefined) reader.order(r.string(o['commandsFrom'], 'commandsFrom'));
  else if (reader.commands.length > 0)
    r.fail('a card names a command, and commandsFrom names no file whose cases order them');
  const title = r.strings(o['title'], 'title');
  if (title.length < 1 || title.length > 2) r.fail('title holds one or two lines');
  const explanation: Explanation = {
    id,
    number: r.integer(o['number'], 'number', 1),
    title,
    question: r.string(o['question'], 'question'),
    cards,
    footer: r.string(o['footer'], 'footer'),
  };
  for (const content of wordsOf(explanation)) {
    movingFacts(r, 'a text', content);
    if (PAGE.test(content)) r.fail(`a text cites a page of the playbook: "${content}"`);
  }
  return explanation;
}
