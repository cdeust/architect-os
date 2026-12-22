import { join } from 'node:path';
import { ARCHITECTURE_DIR, Reader, type Sources } from './architecture-files.js';
import { heldToken, profileFile } from './explanation-file.js';

// docs/diagrams/architecture/three-repositories.json read against its schema (journal §409): the words of the view that
// shows one request crossing architect-os, Spec and Codebase, station by station. The names it draws come from one
// accepted intent; the models that plan are not in the file, they are read from
// tools/plan/models.json, and a bump there makes the committed view stale until it is drawn again.

export const TOGETHER_FILE = join(ARCHITECTURE_DIR, 'three-repositories.json');
export const MODELS_FILE = join('tools', 'plan', 'models.json');
const NAME = 'three-repositories.json';

/** The roles of tools/plan/models.json the view draws, in the order they work. */
const ROLES = ['drafter', 'reviewer', 'panel_reviewer'] as const;
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

export interface Station {
  tag: string;
  title: string;
  stop: string;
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
    note: string;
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

/** The name a reader knows a model by: `claude-fable-5-2` is Fable 5.2. */
export function modelName(id: string): string | undefined {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : undefined;
}

/**
 * The file and tools/plan/models.json, both parsed, and the sandbox profiles its rooms name, read from `sources`;
 * every refusal goes to `reasons`, prefixed with the file.
 */
export function readTogether(value: unknown, models: unknown, sources: Sources, reasons: string[]): Together {
  const r = new Reader(NAME, reasons);
  const text = (o: Json, key: string, where: string) => r.string(o[key], `${where}.${key}`);
  /** The list `key` of `o`: `count` items when the drawing has that many places. */
  const items = (o: Json, key: string, where: string, count?: number) => {
    const list = r.list(o[key], `${where}.${key}`);
    if (count !== undefined && list.length !== count)
      r.fail(`${where}.${key} holds ${list.length} items, the view draws ${count}`);
    return list;
  };
  const texts = (o: Json, key: string, where: string, count: number) =>
    items(o, key, where, count).map((item, i) => r.string(item, `${where}.${key}[${i}]`));
  const objects = (
    o: Json,
    key: string,
    where: string,
    count: number,
    keys: string[],
    optional: string[] = [],
  ) =>
    items(o, key, where, count).map((item, i) =>
      r.object(item, `${where}.${key}[${i}]`, { required: keys, optional }),
    );

  /** The token of a room, read from its profile: what a session holds is never typed. */
  const held = (profile: string) => {
    const token = heldToken(sources.readText(profileFile(profile)));
    if (token === undefined) r.fail(`build names the profile ${profile}, whose file this reader cannot read`);
    return token ?? '';
  };

  const stations = ['intent', 'codebase', 'spec', 'approve', 'build', 'github'];
  const root = r.object(value, 'the view', {
    required: ['kicker', 'title', 'lead', 'desc', 'rail', ...stations, 'seal', 'example'],
  });
  const station = (name: string, keys: string[]): [Json, Station] => {
    const o = r.object(root[name], name, { required: ['tag', 'title', 'stop', ...keys] });
    return [o, { tag: text(o, 'tag', name), title: text(o, 'title', name), stop: text(o, 'stop', name) }];
  };

  const [intent, intentHead] = station('intent', ['lines']);
  const [codebase, codebaseHead] = station('codebase', ['graph', 'finds', 'unclear', 'seal']);
  const graph = r.object(codebase['graph'], 'codebase.graph', { required: ['seed', 'dots', 'caption'] });
  const unclear = r.object(codebase['unclear'], 'codebase.unclear', { required: ['from', 'answer'] });
  const seal = r.object(codebase['seal'], 'codebase.seal', { required: ['text', 'digest'] });
  const digest = text(seal, 'digest', 'codebase.seal');
  if (!/^[0-9a-f]{12}$/.test(digest))
    r.fail('codebase.seal.digest is not the first 12 characters of a digest');
  const [spec, specHead] = station('spec', ['ask', 'reply', 'calls', 'roles', 'pages', 'note']);
  const does = r.object(spec['roles'], 'spec.roles', { required: [...ROLES] });
  const [approve, approveHead] = station('approve', ['merges', 'next']);
  const merges = objects(approve, 'merges', 'approve', 3, ['name', 'files']).map((o, i) => ({
    name: text(o, 'name', `approve.merges[${i}]`),
    files: r.strings(o['files'], `approve.merges[${i}].files`),
  }));
  const files = merges.reduce((sum, m) => sum + m.files.length, 0);
  const counted = `${COUNT[merges.length]} merges, ${COUNT[files]} files`;
  if (approveHead.title.toLowerCase() !== counted)
    r.fail(`approve.title is not "${counted}", what its merges hold`);
  const [build, buildHead] = station('build', ['rooms', 'back', 'key', 'hosted']);
  const [github, githubHead] = station('github', ['steps']);

  return {
    kicker: text(root, 'kicker', 'the view'),
    title: texts(root, 'title', 'the view', 2),
    lead: texts(root, 'lead', 'the view', 2),
    desc: text(root, 'desc', 'the view'),
    rail: text(root, 'rail', 'the view'),
    intent: {
      ...intentHead,
      lines: objects(intent, 'lines', 'intent', 3, ['text'], ['cited']).map((o, i) => ({
        text: text(o, 'text', `intent.lines[${i}]`),
        cited: o['cited'] === undefined ? undefined : text(o, 'cited', `intent.lines[${i}]`),
      })),
    },
    codebase: {
      ...codebaseHead,
      graph: {
        seed: r.integer(graph['seed'], 'codebase.graph.seed', 1),
        dots: r.integer(graph['dots'], 'codebase.graph.dots', 1),
        caption: text(graph, 'caption', 'codebase.graph'),
      },
      finds: objects(codebase, 'finds', 'codebase', 2, ['from', 'name', 'file']).map((o, i) => ({
        from: text(o, 'from', `codebase.finds[${i}]`),
        name: text(o, 'name', `codebase.finds[${i}]`),
        file: text(o, 'file', `codebase.finds[${i}]`),
      })),
      unclear: {
        from: text(unclear, 'from', 'codebase.unclear'),
        answer: text(unclear, 'answer', 'codebase.unclear'),
      },
      seal: { text: text(seal, 'text', 'codebase.seal'), digest },
    },
    spec: {
      ...specHead,
      ask: text(spec, 'ask', 'spec'),
      reply: text(spec, 'reply', 'spec'),
      calls: text(spec, 'calls', 'spec'),
      models: ROLES.map((role) => ({
        name: planner(models, role, reasons),
        does: text(does, role, 'spec.roles'),
      })),
      pages: objects(spec, 'pages', 'spec', 2, ['name', 'lines']).map((o, i) => ({
        name: text(o, 'name', `spec.pages[${i}]`),
        lines: texts(o, 'lines', `spec.pages[${i}]`, 3),
      })),
      note: text(spec, 'note', 'spec'),
    },
    approve: { ...approveHead, merges, next: text(approve, 'next', 'approve') },
    build: {
      ...buildHead,
      rooms: objects(build, 'rooms', 'build', 3, ['name', 'lines', 'profile']).map((o, i) => ({
        name: text(o, 'name', `build.rooms[${i}]`),
        lines: texts(o, 'lines', `build.rooms[${i}]`, 2),
        holds: held(text(o, 'profile', `build.rooms[${i}]`)),
      })),
      back: text(build, 'back', 'build'),
      key: text(build, 'key', 'build'),
      hosted: text(build, 'hosted', 'build'),
    },
    github: {
      ...githubHead,
      steps: objects(github, 'steps', 'github', 6, ['name'], ['under', 'person']).map((o, i) => ({
        name: text(o, 'name', `github.steps[${i}]`),
        under: o['under'] === undefined ? undefined : text(o, 'under', `github.steps[${i}]`),
        person:
          o['person'] !== undefined && r.oneOf(o['person'], `github.steps[${i}].person`, ['yes']) === 'yes',
      })),
    },
    seal: text(root, 'seal', 'the view'),
    example: texts(root, 'example', 'the view', 1),
  };
}

/** The name of the model that plays `role` in the planning of tools/plan/models.json. */
function planner(models: unknown, role: (typeof ROLES)[number], reasons: string[]): string {
  const id = (models as { planning?: Record<string, { model?: unknown }> } | null)?.planning?.[role]?.model;
  const name = typeof id === 'string' ? modelName(id) : undefined;
  if (name === undefined) reasons.push(`${MODELS_FILE}: planning.${role} names no model this view can write`);
  return name ?? '';
}
