import assert from 'node:assert/strict';
import {
  type Copy,
  FX_CHECKER,
  FX_RULESET,
  type Json,
  LONG,
  NEW_BRICK,
  TOKEN,
  brick,
  card,
  explanation,
  nodesOf,
  part,
  profileOf,
  rewrite,
  rowsOf,
} from './architecture-copy.js';
import { CREDENTIAL_SHAPES, PACKAGE_FILE } from './architecture-files.js';

// Broken copies.

const overviewCard = (c: Copy, i: number) => (c.overview['cards'] as Json[])[i]!;

export const BREAKS: Record<string, (c: Copy) => void> = {
  'a brick file that is not JSON': (c) => void c.bricks.set('fx-ship-core.json', '{ not json'),
  'a brick with an unknown key': (c) => void (brick(c, 'fx-ship-core')['colour'] = 'red'),
  'a brick with an unknown status': (c) => void (brick(c, 'fx-ship-core')['status'] = 'done'),
  'a ready brick that names no scenario': (c) => void delete brick(c, 'fx-ship-core')['evidence'],
  'a ready brick whose scenario the tree does not hold': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['features/arch/absent.feature']),
  'a ready brick whose only proof is a pull request': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['https://github.com/cdeust/architect-os/pull/1']),
  'a ready brick that also names a roadmap row': (c) =>
    void (brick(c, 'fx-ship-core')['roadmap'] = ['A sample next row']),
  'a next brick that names no roadmap row': (c) => void delete brick(c, 'fx-approve-next')['roadmap'],
  'a next brick naming a row the roadmap does not hold': (c) =>
    void (brick(c, 'fx-approve-next')['roadmap'] = ['A row the roadmap lacks']),
  'a next row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-approve-next.json'),
  'a gap row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-learn-gap.json'),
  'a gap brick whose id is no gap row': (c) => void (brick(c, 'fx-learn-gap')['gap'] = ['Z-99']),
  'an n/a brick without its reason': (c) => void delete brick(c, 'fx-check-na')['reason'],
  'a brick without its practice': (c) => void delete brick(c, 'fx-ship-core')['practice'],
  'a practice outside the closed list': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['name'] = 'Shipping'),
  'a practice whose pages are not a page': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['pages'] = 'page 44'),
  'a practice none without its reason': (c) =>
    void delete (brick(c, 'fx-serve-one')['practice'] as Json)['reason'],
  'a practice with a sentence of the playbook': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['quote'] = 'a sentence copied from the playbook'),
  'a text that cites a page': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'Every changed line is mutated (p. 32).'),
  'a beyond whose playbook is a sentence': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['playbook'] =
      'p. 32: a hook, or check the diff in review'),
  'a beyond on a brick that is not ready': (c) =>
    void (brick(c, 'fx-approve-next')['beyond'] = {
      slot: 4,
      playbook: { name: 'Subagents', pages: 'p. 28' },
      ours: 'more',
    }),
  'two bricks in one slot': (c) =>
    void (brick(c, 'fx-ship-neighbour')['slot'] = brick(c, 'fx-ship-core')['slot']),
  'a slot past the capacity of its card': (c) => void (brick(c, 'fx-ship-core')['slot'] = 99),
  'two beyond entries in one slot of the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['slot'] = (brick(c, 'fx-ask-core')['beyond'] as Json)[
      'slot'
    ]),
  'a component held by two bricks': (c) =>
    void (brick(c, 'fx-ship-neighbour')['components'] = brick(c, 'fx-ship-core')['components']),
  'a component that is no component of the tree': (c) =>
    void (brick(c, 'fx-ship-core')['components'] = ['plugins/fx']),
  'a text past its room': (c) => void (brick(c, 'fx-ship-core')['text'] = LONG.repeat(3).trim()),
  // Three lines at the paper scale (journal §270), one past the two a title has.
  'a title past its two lines': (c) =>
    void (brick(c, 'fx-ship-core')['title'] = (LONG + LONG.slice(0, 46)).trim()),
  'a count that changes with every pull request': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate counts 436 scenarios.'),
  'a commit': (c) => void (brick(c, 'fx-ship-core')['text'] = 'The gate as it was at 0297dcc7.'),
  'a path the tree does not hold': (c) => void (brick(c, 'fx-ship-core')['paths'] = ['tools/absent']),
  'an anchor the frame does not hold': (c) => void (brick(c, 'fx-ship-core')['anchor'] = 'nowhere'),
  'a frame without its ledger': (c) =>
    void (c.frame['anchors'] as Json[])
      .filter((a) => a['kind'] === 'ledger')
      .forEach((a) => (a['kind'] = 'band')),
  'a card whose command is no script': (c) =>
    void ((c.frame['anchors'] as Json[])[4]!['commands'] = ['ship']),
  'a card whose owner the tree does not hold': (c) =>
    void ((c.frame['anchors'] as Json[])[4]!['owners'] = ['tools/absent']),
  'a card numbered out of its order': (c) => void ((c.frame['anchors'] as Json[])[1]!['number'] = 5),
  'a card of more than four rows of slots': (c) => void ((c.frame['anchors'] as Json[])[0]!['rows'] = 5),
  'an anchor whose id is no identifier': (c) => void ((c.frame['anchors'] as Json[])[0]!['id'] = 'Ask card'),
  'an anchor named twice': (c) => void ((c.frame['anchors'] as Json[])[1]!['id'] = 'ask'),
  'a brick file whose name is no identifier': (c) =>
    void c.bricks.set('Bad name.json', structuredClone(brick(c, 'fx-merge-core'))),
  'the figure of the playbook typed back into the frame': (c) =>
    void (c.frame['plays'] = [{ id: 'capture-intent', name: 'Capture intent' }]),
  'a card name that holds the shape of a GitHub token': (c) =>
    void ((c.frame['anchors'] as Json[])[0]!['name'] = TOKEN),
  // overview.json
  'a status typed into a card of the overview': (c) => void (overviewCard(c, 0)['status'] = 'gap'),
  'a name typed into a card of the overview': (c) => void (overviewCard(c, 0)['name'] = 'Ask'),
  'the cards of the overview out of the order of the frame': (c) =>
    void (c.overview['cards'] as Json[]).reverse(),
  'the overview without the card of an anchor': (c) => void (c.overview['cards'] as Json[]).pop(),
  'a card of the overview for the ledger': (c) =>
    void (c.overview['cards'] as Json[]).push({ ...structuredClone(overviewCard(c, 0)), anchor: 'more' }),
  'a card of the overview in a zone outside the list': (c) => void (overviewCard(c, 2)['zone'] = 'cloud'),
  'a zone past its line': (c) =>
    void ((c.overview['zones'] as Json)['host'] = 'THE HOST OF THE MODEL, SAID AT TOO GREAT A LENGTH'),
  'a reader that does not read a receipt': (c) =>
    void ((c.overview['readers'] as Json)['files'] as Json[]).push({
      path: 'packages/fx-kit/src/kit.ts',
      label: 'code',
    }),
  'a reader of a receipt left out': (c) => {
    const readers = c.overview['readers'] as Json;
    readers['files'] = (readers['files'] as Json[]).filter((f) => f['label'] !== 'deliver');
  },
  'the readers on the card of no station': (c) => void ((c.overview['readers'] as Json)['station'] = 'more'),
  'a card of the overview that cites a page': (c) => void (overviewCard(c, 1)['says'] = 'Plan mode, p. 19'),
  'a card of the overview that counts scenarios': (c) =>
    void (overviewCard(c, 1)['says'] = 'It plays 436 scenarios.'),
  'a card of the overview that holds the shape of a GitHub token': (c) =>
    void (overviewCard(c, 1)['says'] = TOKEN),
  'a card of the overview with a character its font does not measure': (c) =>
    void (overviewCard(c, 0)['says'] = 'A caf\u00e9.'),
  'a reader label with a character its font does not measure': (c) =>
    void (((c.overview['readers'] as Json)['files'] as Json[])[0]!['label'] = 'run\u{1F512}'),
  'a gap whose title is past its two lines': (c) =>
    void (brick(c, 'fx-ask-gap')['title'] = LONG.repeat(2).trim()),
  'the figure of the overview typed back into its file': (c) => void (c.overview['layout'] = { width: 1600 }),
  // explain/
  'an explanation file whose name is no identifier': (c) =>
    void c.explanations.set('Walk again.json', structuredClone(explanation(c, 'walk'))),
  'an explanation that is not JSON': (c) => void c.explanations.set('walk.json', '{ not json'),
  'an explanation of one card': (c) => void (explanation(c, 'walk')['cards'] as Json[]).splice(1),
  'an explanation of nine cards': (c) => {
    const cards = explanation(c, 'merge')['cards'] as Json[];
    for (let i = 0; i < 5; i += 1)
      cards.push({ ...structuredClone(card(c, 'merge', 'review')), id: `more-${i}` });
  },
  'a card named twice': (c) => void (card(c, 'walk', 'rooms')['id'] = 'build'),
  'a card whose id is no identifier': (c) => void (card(c, 'walk', 'build')['id'] = 'Build it'),
  'a card in a zone outside the list': (c) => void (card(c, 'walk', 'build')['zone'] = 'cloud'),
  'a mark typed into a card': (c) => void (card(c, 'merge', 'answer')['status'] = 'gap'),
  'a card whose path the tree does not hold': (c) =>
    void (card(c, 'walk', 'build')['paths'] = ['packages/fx-kit/src/absent.ts']),
  'a card that names no path': (c) => void (card(c, 'walk', 'build')['paths'] = []),
  'a card of six parts': (c) => {
    const parts = card(c, 'merge', 'review')['parts'] as Json[];
    for (let i = 0; i < 5; i += 1) parts.push(structuredClone(parts[0]!));
  },
  'a part of a kind outside the list': (c) => void (part(c, 'merge', 'review')['kind'] = 'photo'),
  'a text with the rows of another part': (c) => void (part(c, 'merge', 'review')['rows'] = []),
  'a text strong by another word': (c) => void (part(c, 'merge', 'review')['strong'] = false),
  'a card that holds the shape of a GitHub token': (c) =>
    void (part(c, 'merge', 'review')['text'] = `The review never sees ${TOKEN}.`),
  'a card text that cites a page': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs (p. 27).'),
  'a card text that counts scenarios': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review reads 436 scenarios.'),
  'a card text with a character its font has no measure for': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'A caf\u00e9.'),
  'a word of a card wider than its room': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'architecture'.repeat(6)),
  'a command of E1 out of the order of its cases': (c) => {
    rowsOf(part(c, 'walk', 'build', 1))[0]!['command'] = 'deliver';
    rowsOf(part(c, 'walk', 'deliver'))[0]!['command'] = 'run-step';
  },
  'a command of E1 that its cases do not hold': (c) =>
    void (rowsOf(part(c, 'walk', 'ask'))[1]!['command'] = 'seal'),
  'a command in an explanation that names no file of cases': (c) =>
    void rowsOf(part(c, 'merge', 'answer')).push({ command: 'deliver', to: 'delivers' }),
  'a job that its workflow does not hold': (c) =>
    void ((rowsOf(part(c, 'merge', 'answer'))[0]!['job'] as Json)['name'] = 'gate-windows'),
  'a script that package.json does not hold': (c) =>
    void (rowsOf(part(c, 'merge', 'land', 1))[0]!['script'] = 'fx-fly'),
  'a row that names two things': (c) => void (rowsOf(part(c, 'merge', 'land', 1))[0]!['command'] = 'deliver'),
  'a row that names nothing': (c) => void delete rowsOf(part(c, 'merge', 'land', 1))[0]!['script'],
  'a hop typed on the row of a profile': (c) =>
    void (rowsOf(part(c, 'walk', 'rooms'))[0]!['to'] = 'host proxy'),
  'a token typed on the row of a profile': (c) =>
    void (rowsOf(part(c, 'walk', 'rooms'))[0]!['holds'] = 'no token'),
  'a token typed on a holder that names a profile': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[1]!['holds'] = 'one token'),
  'a profile no file holds': (c) => void (nodesOf(part(c, 'walk', 'build'))[1]!['profile'] = 'fx-absent'),
  'a profile that reaches a port the reader does not know': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf(['127.0.0.1:${otherPort}'])),
  'a profile that reaches two ports of the host': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf(['127.0.0.1:${brokerPort}', '127.0.0.1:${callbackPort}'])),
  'a profile that holds a token the reader does not know': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf([], '${otherToken}')),
  'a ruleset that requires no check': (c) => rewrite(c, FX_RULESET, () => '{"rules": []}'),
  'a ruleset that requires a check longer than the card': (c) =>
    rewrite(c, FX_RULESET, (text) => text.replace('gate-macos', `gate-${'macos-'.repeat(9)}x`)),
  'a flow of four holders': (c) =>
    void nodesOf(part(c, 'merge', 'open')).push({ name: 'Main', lines: ['waits'] }),
  'a flow of three holders with a word on its way': (c) => void (part(c, 'merge', 'open')['go'] = 'a push'),
  'a holder of three lines': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[0]!['lines'] = ['one', 'two', 'three']),
  'a holder whose name is wider than its frame': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[0]!['name'] = 'The whole host'),
  'a track of one point': (c) => void (part(c, 'merge', 'land')['points'] as Json[]).splice(1),
  'a point of a track where a person is not true': (c) =>
    void ((part(c, 'merge', 'land')['points'] as Json[])[1]!['person'] = 'owner'),
  'two points of a track whose words touch': (c) => {
    const points = part(c, 'merge', 'land')['points'] as Json[];
    points[1]!['under'] = 'approves the whole change and then merges';
  },
  'a sheet of seven lines': (c) =>
    void ((part(c, 'walk', 'deliver', 1)['sheets'] as Json[])[0]!['lines'] = [...'abcdefg']),
  'a stop past its line': (c) => void (card(c, 'merge', 'answer')['stop'] = LONG.trim()),
  'explanations numbered with a gap': (c) => void (explanation(c, 'merge')['number'] = 6),
  'an explanation title past its room': (c) => void (explanation(c, 'walk')['title'] = [LONG.trim()]),
  'an explanation title of three lines': (c) =>
    void (explanation(c, 'walk')['title'] = ['one', 'two', 'three']),
  // The files of the tree the views read, and the room of the drawing.
  'the shapes of a credential unreadable': (c) => {
    const read = c.readText;
    c.readText = (path) => (path === CREDENTIAL_SHAPES ? undefined : read(path));
  },
  'a package.json unreadable': (c) => {
    const read = c.readText;
    c.readText = (path) => (path === PACKAGE_FILE ? undefined : read(path));
  },
  'a beyond slot past the capacity of the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['slot'] = 99),
  'a frame title past its room': (c) => void (c.frame['title'] = LONG.repeat(2).trim()),
  'components that do not fit beside the badges': (c) => {
    // Three more components of the tree, each a directory of its own, held by the brick alone.
    const wide = [
      'tools/fx-a-component-with-a-long-name',
      'tools/fx-another-long-component',
      'tools/fx-a-third-one',
    ];
    const kind = c.kindOf;
    c.kindOf = (path) => (wide.includes(path) ? 'directory' : kind(path));
    brick(c, 'fx-ship-core')['components'] = ['tools/fx-ship', ...wide];
  },
  'a beyond past its room in the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['ours'] = LONG.repeat(3).trim()),
  // One unit past the line at the paper scale (journal §270): the four marks and their words reach 1537, 1536 at most.
  'a legend past its line': (c) =>
    void ((c.frame['legend'] as Json)['ready'] = (LONG + LONG.slice(0, 45)).trim()),
  // A character past the measure of its font (paper-kit.ts) is refused by name, never drawn at a guessed width.
  'a brick title with a character its font has no measure for': (c) =>
    void (brick(c, 'fx-ship-core')['title'] = 'The core of sh\u00efp'),
  'a brick text with a character its font has no measure for': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'A caf\u00e9 on the way.'),
  'a practice with a character its font has no measure for': (c) =>
    void ((brick(c, 'fx-serve-one')['practice'] as Json)['reason'] = 'ours, a caf\u00e9'),
  'a beyond with a character its font has no measure for': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['ours'] = 'a caf\u00e9'),
  'a subtitle with a character its font has no measure for': (c) =>
    void (c.frame['subtitle'] = 'A caf\u00e9 of the scenarios.'),
  'a legend with a character its font has no measure for': (c) =>
    void ((c.frame['legend'] as Json)['next'] = 'a caf\u00e9'),
  'a card name with a character its font has no measure for': (c) =>
    void ((c.frame['anchors'] as Json[])[0]!['name'] = '\u00c0sk'),
  'a subtitle past its two lines': (c) => void (c.frame['subtitle'] = LONG.repeat(4).trim()),
  // 189 characters of the monospace label, 1368 units: two past the room of a line of facts.
  'a frame without its kicker': (c) => void delete c.frame['kicker'],
  // 204 characters of the monospace label, 1477 units: one character past the room of the lockup, 1472; 203 fit.
  'a kicker past its room': (c) => void (c.frame['kicker'] = 'K'.repeat(204)),
  'a kicker with a character its font has no measure for': (c) => void (c.frame['kicker'] = 'A CAF\u00c9'),
  'a kicker that holds the shape of a GitHub token': (c) => void (c.frame['kicker'] = TOKEN),
  'the practices of a card past their line': (c) =>
    void ((c.frame['anchors'] as Json[])[0]!['practices'] = [
      { name: 'none', reason: `${LONG.repeat(2)}end` },
    ]),
};
