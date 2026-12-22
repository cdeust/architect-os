import type { ProfileTemplate } from '@architect-os/sandbox';

// docs/diagrams/isolation-profiles.svg read back against the profile files, apart from the code that draws it: what each
// card says is held to lists this file works out by itself, so a generator that dropped or moved a value is seen even
// when the committed view is what it gives.

/** The label of each section, and the exact values that must stand under it. */
type Said = Map<string, string[]>;

const unescape = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|amp);/g, (_, n: string) => {
    return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n]!;
  });

/** What the cards of a view say, by the id of their group: the exact values under the label of each section. */
export function cardsOf(svg: string): Map<string, Said> {
  const cards = new Map<string, Said>();
  for (const [, id, body] of svg.matchAll(/<g id="profile-(\w+)"[^>]*>\n([\s\S]*?)\n<\/g>/g)) {
    const said: Said = new Map();
    let label = '';
    for (const [, role, content] of body!.matchAll(
      /<text [^>]*data-type-role="([\w-]+)"[^>]*>([^<]*)<\/text>/g,
    ))
      if (role === 'legend') said.set((label = unescape(content!)), []);
      else if (role === 'label') said.get(label)?.push(unescape(content!));
    cards.set(id!, said);
  }
  return cards;
}

/** What the card of each profile must say, and the last one, from the profile files alone. */
function expected(profiles: Readonly<Record<string, ProfileTemplate>>): Map<string, Said> {
  const all = Object.values(profiles);
  const everywhere = (list: 'denyWrite' | 'denyRead', v: string) =>
    all.every((t) => t.srt.filesystem[list].includes(v));
  const out = new Map<string, Said>();
  for (const [id, { srt, env }] of Object.entries(profiles)) {
    const fs = srt.filesystem;
    out.set(
      id,
      new Map([
        ['May write', fs.allowWrite],
        ['May read, not change', (fs.allowRead ?? []).filter((v) => !fs.allowWrite.includes(v))],
        ['Cannot write', fs.denyWrite.filter((v) => !everywhere('denyWrite', v))],
        ['Cannot read', fs.denyRead.filter((v) => !everywhere('denyRead', v))],
        ['Reaches', srt.network.allowedDomains],
        [
          'Receives a token as',
          Object.keys(env.set).filter((name) => /\$\{(session|task)Token\}/.test(env.set[name]!)),
        ],
      ]),
    );
  }
  const first = all[0]!.srt.filesystem;
  out.set(
    'all',
    new Map([
      ['None may write', first.denyWrite.filter((v) => everywhere('denyWrite', v))],
      ['None may read', first.denyRead.filter((v) => everywhere('denyRead', v))],
    ]),
  );
  return out;
}

/** Where a view and the profile files part, one sentence each; an empty list when every card says its profile. */
export function isolationDefects(svg: string, profiles: Readonly<Record<string, ProfileTemplate>>): string[] {
  const cards = cardsOf(svg);
  const defects: string[] = [];
  for (const [id, sections] of expected(profiles)) {
    const card = cards.get(id);
    if (!card) {
      defects.push(`${id} has no card`);
      continue;
    }
    for (const [label, values] of sections) {
      const drawn = card.get(label) ?? [];
      if (drawn.join('\n') !== values.join('\n'))
        defects.push(
          `${id}, ${label}: draws "${drawn.join(', ')}", and its profile gives "${values.join(', ')}"`,
        );
    }
    for (const label of card.keys())
      if (!sections.has(label)) defects.push(`${id} has a section "${label}" no list of a profile gives`);
  }
  return defects;
}
