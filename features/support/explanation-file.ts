import { ID, PAGE, Reader, movingFacts, type Reading, type Sources } from './architecture-reader.js';
import { caseLabels, placeDefect } from './view-facts.js';
import { cadenceOf, heldBy, jobsHolding, jobsOf, scheduled } from './workflow-jobs.js';

// docs/diagrams/architecture/explain/<id>.json: one question about how architect-os works, answered by a few cards read
// from top to bottom (journal §410). A card makes one claim and shows its mechanism in parts of a closed list: a flow
// from one holder to the next, rows from a name to what it does, a track of points, sheets, a text. What a file of the
// tree already says is not typed here: a profile gives its hop, its other hosts and its token; a ruleset its required
// checks; a job what it holds, and a workflow how often GitHub starts it (journal §447). What is typed is held to the
// tree by its name: a job is a job of its workflow, a command a case of its file in its order, a script a script of
// package.json, a program one that prints a table of rattle/. Each card names at least one symbol of the code that does
// what it says, as path#symbol, and rows that say they show every job, schedule or program of a kind leave none out.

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
export type RowKind = 'words' | 'command' | 'job' | 'script' | 'profile' | 'schedule' | 'program';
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

/** A row whose words a file of the tree gives: what it is, what it holds, and the place that says so. */
interface Named {
  from: string;
  holds: string;
  key: string;
}

/** The name of a workflow file, without its folder and its ending. */
const fileName = (path: string) => path.replace(/^.*\/|\.yml$/g, '');

const CARDS = { least: 2, most: 8 };

/** The programs proved in Rattle: each prints one table. */
const TABLES = 'rattle/tables';
const tableOf = (program: string) => `${TABLES}/${program}.tsv`;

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

  /** A job of a workflow, what it holds, and its place in the tree. */
  private job(value: unknown, where: string, card: string): Named {
    const o = this.r.object(value, where, { required: ['workflow', 'name'] });
    const workflow = this.r.string(o['workflow'], `${where}.workflow`);
    const from = this.r.string(o['name'], `${where}.name`);
    const job = jobsOf(this.sources.readText(workflow) ?? '').get(from);
    if (job === undefined) this.r.fail(`card ${card} names the job ${from}, which is no job of ${workflow}`);
    const holds = heldBy(job ?? '');
    if (holds === undefined)
      this.r.fail(`card ${card} names the job ${from}, which reads a secret this reader has no word for`);
    return { from, holds: holds ?? '', key: `${workflow}#${from}` };
  }

  /** A workflow GitHub starts on a schedule, and how often. */
  private schedule(value: unknown, where: string, card: string): Named {
    const path = this.r.string(value, where);
    const holds = cadenceOf(this.sources.readText(path));
    if (holds === undefined) this.r.fail(`card ${card} reads no schedule it can say from ${path}`);
    return { from: fileName(path), holds: holds ?? '', key: path };
  }

  private program(value: unknown, where: string, card: string): Named {
    const name = this.r.string(value, where);
    if (this.sources.kindOf(tableOf(name)) !== 'file')
      this.r.fail(`card ${card} names the program ${name}, which prints no table of ${TABLES}`);
    return { from: name.replaceAll('_', ' '), holds: '', key: tableOf(name) };
  }

  /** What rows that show every job, schedule or program of a kind must name: nothing of it is left out, nor added. */
  private every(value: unknown, where: string, card: string, shown: readonly string[]): void {
    const kinds = this.r.strings(value, where);
    const all = kinds.flatMap((kind) =>
      kind === 'schedule'
        ? scheduled(this.sources)
        : kind === 'program'
          ? this.sources.listFiles(TABLES)
          : jobsHolding(kind, this.sources),
    );
    for (const key of all)
      if (!shown.includes(key)) this.r.fail(`card ${card} says every ${kinds.join(' and ')}, without ${key}`);
    for (const key of shown)
      if (!all.includes(key)) this.r.fail(`card ${card} says every ${kinds.join(' and ')}, and shows ${key}`);
  }

  private row(value: unknown, where: string, card: string): Row & { key: string } {
    const read = ['job', 'schedule', 'program'] as const;
    const kinds = ['from', 'command', 'script', 'profile', ...read] as const;
    const o = this.r.object(value, where, { required: [], optional: [...kinds, 'to', 'under', 'holds'] });
    const named = kinds.filter((k) => o[k] !== undefined);
    if (named.length !== 1) this.r.fail(`${where} names one of ${kinds.join(', ')}, and only one`);
    const kind = named[0] ?? 'from';
    const typed = (keys: string[], whose: string) => {
      for (const key of keys)
        if (o[key] !== undefined) this.r.fail(`${where} types ${key}, which the file of its ${whose} says`);
    };
    if (kind === 'profile') {
      const from = this.r.string(o['profile'], `${where}.profile`);
      typed(['to', 'under', 'holds'], 'profile');
      const reach = this.reach(from, card);
      const under = outside(reach.hosts.length);
      return { kind, from, to: reach.hop, under, holds: reach.token, key: from };
    }
    const words = {
      to: this.r.string(o['to'], `${where}.to`),
      under: this.optional(o['under'], `${where}.under`),
    };
    const reader = read.find((k) => k === kind);
    if (reader) {
      typed(['holds'], kind);
      return { kind: reader, ...words, ...this[reader](o[kind], `${where}.${kind}`, card) };
    }
    const from = this.r.string(o[kind], `${where}.${kind}`);
    if (kind === 'command') this.commands.push({ card, command: from });
    if (kind === 'script' && !this.scripts.has(from))
      this.r.fail(`card ${card} names the script ${from}, which is no script of package.json`);
    const holds = this.optional(o['holds'], `${where}.holds`);
    return { kind: kind === 'from' ? 'words' : (kind as RowKind), from, ...words, holds, key: from };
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

  private rows(o: Record<string, unknown>, where: string, card: string): Row[] {
    const read = this.some(o['rows'], `${where}.rows`, 1, 8, (v, w) => this.row(v, w, card));
    // Two jobs of one name are told apart by their workflow: its name is written in place of theirs.
    const rows = read.map((row) =>
      row.kind === 'job' && read.filter((other) => other.from === row.from).length > 1
        ? { ...row, from: fileName(row.key.split('#')[0]!) }
        : row,
    );
    if (o['every'] === undefined) return rows;
    const shown = rows.map((row) => row.key);
    this.every(o['every'], `${where}.every`, card, shown);
    // What every row of a card holds is said once, by its words: a pill on each of them would say nothing more.
    const same = rows.every((row) => row.kind === 'job' && row.holds === rows[0]!.holds);
    return same ? rows.map((row) => ({ ...row, holds: '' })) : rows;
  }

  private part(value: unknown, where: string, card: string): Part {
    const keys = ['nodes', 'go', 'back', 'rows', 'points', 'sheets', 'text', 'strong', 'ruleset', 'every'];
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
        return { kind, rows: this.rows(only(['rows'], ['every']), where, card) };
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
    else if (!paths.some((path) => path.includes('#')))
      this.r.fail(`card ${id} names no symbol of the code it draws, as path#symbol`);
    for (const path of paths) {
      const defect = placeDefect(path, this.sources);
      if (defect !== undefined) this.r.fail(`card ${id} ${defect}`);
    }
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
  { sources, facts, scripts, reasons }: Reading,
): Explanation | undefined {
  const file = `explain/${name}`;
  const r = new Reader(file, reasons, facts);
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
