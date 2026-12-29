import assert from 'node:assert/strict';
import {
  type Copy,
  FX_CHECKER,
  FX_GATE,
  FX_KIT,
  FX_MODELS,
  FX_NIGHTLY,
  FX_OTHER,
  FX_PIN,
  FX_RULESET,
  type Json,
  LONG,
  NEW_BRICK,
  TOKEN,
  brick,
  card,
  explanation,
  fact,
  nodesOf,
  part,
  profileOf,
  rewrite,
  rowsOf,
} from './architecture-copy.js';
import { CREDENTIAL_SHAPES, PACKAGE_FILE } from './architecture-files.js';
import { MODEL_EVIDENCE } from './diagram-model.js';

// Broken copies.

const overviewCard = (c: Copy, i: number) => (c.overview['cards'] as Json[])[i]!;

/** The job of main in the gate of the model takes the change too, each in its folder, and starts `command`. */
const takesBoth = (c: Copy, command: string) =>
  rewrite(c, FX_GATE, (text) =>
    text.replace(
      / {6}- name: Take the files of main\n(.*\n)(.*\n)(.*\n)/,
      (_, uses: string, inputs: string, ref: string) =>
        `      - name: Take the change\n${uses}${inputs}          path: judged\n` +
        `      - name: Take the files of main\n${uses}${inputs}${ref}          path: judge\n` +
        `      - run: ${command}\n`,
    ),
  );

export const BREAKS: Record<string, (c: Copy) => void> = {
  'a brick file that is not JSON': (c) => void c.bricks.set('fx-ship-core.json', '{ not json'),
  'a brick with an unknown key': (c) => void (brick(c, 'fx-ship-core')['colour'] = 'red'),
  'a brick with an unknown status': (c) => void (brick(c, 'fx-ship-core')['status'] = 'done'),
  'a ready brick that names no scenario': (c) => void delete brick(c, 'fx-ship-core')['evidence'],
  'a ready brick whose scenario the tree does not hold': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['features/arch/absent.feature']),
  'a ready brick whose scenario file holds no scenario': (c) =>
    rewrite(c, MODEL_EVIDENCE, () => 'Feature: shown\n  # Scenario: it was shown\n'),
  'a ready brick whose only proof is a pull request': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['https://github.com/cdeust/architect-os/pull/1']),
  'a ready brick that also names a roadmap row': (c) =>
    void (brick(c, 'fx-ship-core')['roadmap'] = ['A sample next row']),
  'a next brick that names no roadmap row': (c) => void delete brick(c, 'fx-approve-next')['roadmap'],
  'a next brick naming a row the roadmap does not hold': (c) =>
    void (brick(c, 'fx-approve-next')['roadmap'] = ['A row the roadmap lacks']),
  'a next row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-approve-next.json'),
  'a gap row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-learn-gap.json'),
  'a gap row of the roadmap named otherwise than its brick': (c) =>
    void (c.roadmap.find((row) => row.id === 'Z-1')!.label = 'A sample gap'),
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
  'a text past its room': (c) => void (brick(c, 'fx-ship-core')['text'] = LONG.repeat(5).trim()),
  'a text past its room under a title of two lines': (c) => {
    brick(c, 'fx-ship-core')['title'] = LONG.slice(0, 60).trim();
    brick(c, 'fx-ship-core')['text'] = LONG.repeat(3).trim();
  },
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
  // facts.json, and what the generator reads of the code, the workflows and the proved programs (journal §447).
  'a count typed into a card text': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs twice.'),
  'a count in words past twenty': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review reads thirty files.'),
  'a count written against its unit': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review has a 2-hour limit.'),
  'a size written against its unit': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review holds 16GiB.'),
  'a count that is the whole text of a card': (c) => void (part(c, 'merge', 'review')['text'] = '16'),
  'a count typed into a brick': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate runs on 2 systems.'),
  'a version typed into a card text': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs on 0.16.0.'),
  'a card text that names a fact the file does not hold': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'It runs {absent} times.'),
  'a fact whose constant the code no longer holds': (c) =>
    rewrite(c, FX_KIT, (text) => text.replace('LAST_TRY', 'LAST_ROUND')),
  'a fact read in a way the reader does not know': (c) => void (fact(c, 'tries')['read'] = 'typed'),
  'a fact that does not say its file': (c) => void delete fact(c, 'tries')['file'],
  'a fact with a value typed beside its place': (c) => void (fact(c, 'tries')['value'] = 2),
  'a fact written in a form the list does not hold': (c) => void (fact(c, 'tries')['as'] = 'roman'),
  'a model the view cannot name': (c) =>
    rewrite(c, FX_MODELS, (text) => text.replace('claude-opus-5-5', 'opus')),
  'a fact of another repository whose pin moved': (c) =>
    rewrite(c, FX_PIN, (text) => text.replace('0123', '3210')),
  'the facts that are no object': (c) => void (c.facts = [] as unknown as Json),
  'a card that names no symbol': (c) =>
    void (card(c, 'walk', 'build')['paths'] = ['packages/fx-kit/src/kit.ts']),
  'a card whose symbol the code no longer declares': (c) =>
    rewrite(c, FX_KIT, (text) => text.replace('function buildKit() {}', 'const calls = [buildKit()];')),
  'what a job holds typed on its row': (c) =>
    void (rowsOf(part(c, 'nightly', 'holds', 1))[0]!['holds'] = 'nothing'),
  'a job that reads a secret the reader has no word for': (c) =>
    rewrite(c, FX_NIGHTLY, (text) => text.replace('- run: sign', '- run: sign ${{ secrets.NEW_KEY }}')),
  'a job that gains the credential of a card that shows every job': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('- run: report', '- run: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}'),
    ),
  'a job that gains the credential by an alias of the steps of another job': (c) =>
    rewrite(c, FX_NIGHTLY, (text) =>
      text
        .replace('  read:\n    steps:\n', '  read:\n    steps: &given\n')
        .replace('    steps:\n      - run: sign\n', '    steps: *given\n'),
    ),
  'a job that is another one by an alias': (c) =>
    rewrite(c, FX_NIGHTLY, (text) =>
      text.replace('  read:\n', '  read: &given\n').replace('  sign:\n', '  twin: *given\n  sign:\n'),
    ),
  'a job that gains the credential by an alias, past a comment at the margin': (c) =>
    rewrite(c, FX_NIGHTLY, (text) =>
      text
        .replace('  read:\n    steps:\n', '  read:\n    steps: &a.1\n      - run: first\n# then\n')
        .replace('    steps:\n      - run: sign\n', '    steps: # as above\n      *a.1\n'),
    ),
  'a job that is another one by an alias, as the guide of GitHub writes it': (c) =>
    rewrite(c, FX_NIGHTLY, (text) =>
      text
        .replace('  read:\n', '  read: &given # one\n')
        .replace('  sign:\n', '  twin: *given # the same\n  sign:\n'),
    ),
  'a job with every right to write, on a card that shows every identity': (c) => {
    part(c, 'nightly', 'holds')['every'] = ['identity'];
    rewrite(c, FX_OTHER, (text) => text.replace('jobs:', 'permissions: write-all\njobs:'));
  },
  'a job that names the credential in small letters': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('- run: report', '- run: ${{ secrets.claude_code_oauth_token }}'),
    ),
  'a job that names the credential first on a line of an expression': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace(
        '- run: report',
        "- run: |\n          ${{ format('{0}',\n          secrets.CLAUDE_CODE_OAUTH_TOKEN) }}",
      ),
    ),
  'a job that names the credential after quoted braces': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('- run: report', "- run: ${{ format('}}{0}', secrets.CLAUDE_CODE_OAUTH_TOKEN) }}"),
    ),
  'a job that names a secret in brackets': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('- run: report', "- run: ${{ secrets['CLAUDE_CODE_OAUTH_TOKEN'] }}"),
    ),
  'a job that takes every secret at once': (c) =>
    rewrite(c, FX_OTHER, (text) => text.replace('- run: report', '- run: ${{ toJSON(secrets) }}')),
  'a job that takes the credential from the environment of its workflow': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('jobs:', 'env:\n  KEY: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\njobs:'),
    ),
  'a job without the credential on a card that shows every job': (c) =>
    void rowsOf(part(c, 'nightly', 'holds')).push(
      structuredClone(rowsOf(part(c, 'nightly', 'holds', 1))[1]!),
    ),
  'a schedule the reader cannot say': (c) =>
    rewrite(c, FX_NIGHTLY, (text) => text.replace('17 3 * * *', '17 3 1 * *')),
  'a schedule of a second time': (c) =>
    rewrite(c, FX_NIGHTLY, (text) =>
      text.replace("    - cron: '17 3 * * *'\n", (at) => `${at}    - cron: 5 9 * * *\n`),
    ),
  'a workflow that starts to run on a schedule': (c) =>
    rewrite(c, FX_OTHER, (text) => text.replace('workflow_call:', "schedule:\n    - cron: '5 1 * * 1'")),
  'a workflow that starts to run on a schedule written without quotes': (c) =>
    rewrite(c, FX_OTHER, (text) =>
      text.replace('workflow_call:', 'schedule:\n    # each week\n    - cron: 5 1 * * 1'),
    ),
  'a workflow that starts to run on a schedule written on one line': (c) =>
    rewrite(c, FX_OTHER, (text) => text.replace('workflow_call:', 'schedule: [{ cron: "5 1 * * 1" }]')),
  'a size that is no whole number of GiB': (c) =>
    rewrite(c, FX_MODELS, (text) => text.replace('2147483648', '2147483647')),
  'a fact that holds in one place, in a sentence that does not name it': (c) =>
    void (part(c, 'nightly', 'facts')['text'] = 'It repairs a refused page. It does so {repairs} at most.'),
  'a job of a workflow that a card of its files leaves out': (c) =>
    rewrite(c, FX_GATE, (text) => `${text}  gate-extra:\n    steps:\n      - run: play\n`),
  'a job of a workflow it calls that a card of its files leaves out': (c) =>
    rewrite(c, FX_GATE, (text) => `${text}  report:\n    uses: ./.github/workflows/fx-other.yml\n`),
  'a job that starts to run the files of main': (c) =>
    rewrite(c, FX_GATE, (text) =>
      text.replace(
        /(gate-linux:\n    steps:\n      - uses: \S+\n)/,
        '$1        with:\n          ref: ${{ job.workflow_sha }}\n',
      ),
    ),
  'a job that starts to run the files of the change': (c) =>
    rewrite(c, FX_GATE, (text) => text.replace(/\n {8}with:\n {10}ref: .*/, '')),
  'a job of main that also takes the change, and starts a script of it': (c) =>
    takesBoth(c, 'python3 -I judged/play.py'),
  'a job of main that also takes the change, and starts a script of it by a path through main': (c) =>
    takesBoth(c, 'python3 -I judge/../judged/play.py'),
  'a job of main that also takes the change, and starts a command after its script': (c) =>
    takesBoth(c, 'python3 -I judge/read.py judged; ./judged/play'),
  'a job of main that also takes the change, and goes into its folder': (c) =>
    takesBoth(c, '|\n          cd judged\n          npm test'),
  'a job of main that also takes the change, and starts a script of it on a second line': (c) =>
    takesBoth(c, '|\n          echo one\n          judged/play'),
  'a job of main that also takes the change, and works in its folder': (c) =>
    takesBoth(c, 'npm test\n        working-directory: judged'),
  'a job that takes a commit the reader cannot say': (c) =>
    rewrite(c, FX_GATE, (text) => text.replace('${{ job.workflow_sha }}', 'v1')),
  'rows of jobs that hold a word': (c) =>
    void (rowsOf(part(c, 'nightly', 'judges'))[0] = { from: 'a person', to: 'judges it' }),
  'the checks of a workflow that gives none of them': (c) =>
    rewrite(c, FX_RULESET, (text) => text.replaceAll('gate-', 'review-')),
  'a text true while a brick is owed, once it owes nothing': (c) =>
    void (brick(c, 'fx-approve-core')['text'] = 'A ready brick.'),
  'a text true while a brick is owed, of no brick': (c) =>
    void (part(c, 'nightly', 'judges', 3)['while'] = 'fx-absent'),
  'a proved program that prints no table': (c) =>
    void (rowsOf(part(c, 'nightly', 'clock', 1))[0]!['program'] = 'fx_absent'),
  'a proved program that no row shows': (c) => {
    const list = c.listFiles;
    c.listFiles = (path) => [
      ...list(path),
      ...(path === 'rattle/tables' ? ['rattle/tables/fx_new.tsv'] : []),
    ];
  },
  'a proved program that two rows show': (c) => {
    const rows = rowsOf(part(c, 'nightly', 'clock', 1));
    rows.push({ ...rows[0]! });
  },
  'a workflow of the other ending GitHub reads, that starts to run on a schedule': (c) => {
    const [list, read] = [c.listFiles, c.readText];
    const other = FX_OTHER.replace('.yml', '-too.yaml');
    c.listFiles = (path) => [...list(path), ...(path === '.github/workflows' ? [other] : [])];
    c.readText = (path) => (path === other ? "on:\n  schedule:\n    - cron: '5 1 * * 1'\n" : read(path));
  },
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
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['ours'] = LONG.repeat(5).trim()),
  'a kicker past its line': (c) => void (c.frame['kicker'] = 'K'.repeat(62)),
  'a word of the frame wider than the view': (c) => void (c.frame['title'] = 'architecture'.repeat(3)),
  'a command wider than its card': (c) => {
    const script = 'x'.repeat(50);
    (c.frame['anchors'] as Json[])[0]!['commands'] = [script];
    rewrite(c, PACKAGE_FILE, (text) => text.replace('"scripts": {', `"scripts": {"${script}": "node x.js",`));
  },
  'a practice past its line': (c) =>
    void ((brick(c, 'fx-serve-one')['practice'] as Json)['reason'] = LONG.trim()),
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
  'a frame without its kicker': (c) => void delete c.frame['kicker'],
  'a kicker with a character its font has no measure for': (c) => void (c.frame['kicker'] = 'A CAF\u00c9'),
  'a kicker that holds the shape of a GitHub token': (c) => void (c.frame['kicker'] = TOKEN),
};
