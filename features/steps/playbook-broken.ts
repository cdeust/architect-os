import assert from 'node:assert/strict';
import {
  brick,
  copyOf,
  nameRows,
  playbookJson,
  practice,
  view,
  type Json,
  type PlaybookCopy,
} from '../support/playbook-copy.js';
import { Then, When } from './helpers.js';

// The broken copies of features/arch/playbook-diagram.feature, each refused by its name.

const TOKEN = ['gh', 'p_', 'A'.repeat(24)].join('');
/** A word wider than any line of the view. */
const LONG = 'architecture'.repeat(8);

const BREAKS: Record<string, (c: PlaybookCopy) => void> = {
  'a file that is not JSON': (c) => {
    c.playbook = '{ "title": ';
  },
  'an unknown practice': (c) => {
    practice(c, 'capture-intent')['name'] = 'Pair programming';
  },
  'an edge to a missing node': (c) => {
    (playbookJson(c)['edges'] as Json[])[0]!['to'] = 'absent';
  },
  'an edge of a third kind': (c) => {
    (playbookJson(c)['edges'] as Json[])[0]!['kind'] = 'maybe';
  },
  'a cycle': (c) => {
    (playbookJson(c)['edges'] as Json[]).push({
      from: 'closing-the-loop',
      to: 'capture-intent',
      kind: 'helps',
    });
  },
  'a status typed into a practice': (c) => {
    practice(c, 'capture-intent')['status'] = 'covered';
  },
  'a coverage typed into a practice': (c) => {
    practice(c, 'capture-intent')['coverage'] = 'partial';
  },
  'an entry point with a required predecessor': (c) => {
    const edge = (playbookJson(c)['edges'] as Json[]).find(
      (e) => e['from'] === 'claude-md' && e['to'] === 'plan-mode',
    )!;
    edge['kind'] = 'requires';
  },
  'a practice not marked entry that nothing is required before': (c) => {
    practice(c, 'hooks')['entry'] = false;
  },
  'a practice of the closed list left out': (c) => {
    const json = playbookJson(c);
    json['practices'] = (json['practices'] as Json[]).filter((p) => p['id'] !== 'auto-mode');
  },
  'an edge that joins a practice drawn outside the graph': (c) => {
    (playbookJson(c)['edges'] as Json[]).push({ from: 'auto-mode', to: 'evals', kind: 'helps' });
  },
  'a figure page that is not a page': (c) => {
    (playbookJson(c)['figure'] as Json)['page'] = 'page nine';
  },
  'a figure page past the room of the kicker': (c) => {
    (playbookJson(c)['figure'] as Json)['page'] = `p. ${'9'.repeat(80)}`;
  },
  'a brick that cites a page outside its practice': (c) => {
    brick(c, 'fx-approve-next')['practice'] = { name: 'Auto mode', pages: 'p. 22' };
  },
  'a practice no brick cites': (c) => {
    brick(c, 'fx-approve-next')['practice'] = { name: 'none', reason: 'a scenario took its practice away' };
  },
  'a title with a word past its room': (c) => {
    playbookJson(c)['title'] = `What ${LONG} builds`;
  },
  'a practice whose id is no identifier': (c) => {
    practice(c, 'capture-intent')['id'] = 'Capture Intent';
  },
  'a practice whose pages are not a page': (c) => {
    practice(c, 'capture-intent')['pages'] = 'page 11';
  },
  'a practice whose entry is not true or false': (c) => {
    practice(c, 'capture-intent')['entry'] = 'yes';
  },
  'two practices of one id': (c) => {
    (playbookJson(c)['practices'] as Json[])[1]!['id'] = (playbookJson(c)['practices'] as Json[])[0]!['id'];
  },
  'a practice drawn twice': (c) => {
    (playbookJson(c)['practices'] as Json[])[1]!['name'] = (playbookJson(c)['practices'] as Json[])[0]![
      'name'
    ];
  },
  'an edge from a practice to itself': (c) => {
    const edge = (playbookJson(c)['edges'] as Json[])[0]!;
    edge['to'] = edge['from'];
  },
  'an edge drawn twice': (c) => {
    const edges = playbookJson(c)['edges'] as Json[];
    edges.push(structuredClone(edges[0]!));
  },
  'a practice outside the graph marked entry': (c) => {
    practice(c, 'auto-mode')['entry'] = true;
  },
  'pages past the room of a block': (c) => {
    const pages = `p. ${'1'.repeat(20)}-${'2'.repeat(20)}`;
    practice(c, 'capture-intent')['pages'] = pages;
    for (const value of c.sources.bricks.values()) {
      const p = (value as Json)['practice'] as Json;
      if (p['name'] === 'Capture intent') p['pages'] = pages;
    }
  },
  'gaps past the room of their block': (c) => {
    const ids = ['Z-21', 'Z-22', 'Z-23', 'Z-24', 'Z-25', 'Z-26', 'Z-27', 'Z-28', 'Z-29', 'Z-30'];
    brick(c, 'fx-build-gap')['gap'] = ['Z-11', ...ids];
    c.sources = {
      ...c.sources,
      roadmap: [...c.sources.roadmap, ...ids.map((id) => ({ mark: 'gap' as const, id, label: id }))],
    };
    nameRows(c);
  },
  'every practice outside the graph': (c) => {
    const json = playbookJson(c);
    for (const p of json['practices'] as Json[]) {
      p['outside'] = true;
      p['entry'] = false;
    }
    json['edges'] = [];
  },
  'a subtitle with a word past its room': (c) => {
    playbookJson(c)['subtitle'] = `A square is ${LONG}.`;
  },
  'a footnote with a word past its room': (c) => {
    playbookJson(c)['beyond'] = `bricks cite ${LONG}`;
  },
  'a practice outside the graph by another word': (c) => {
    practice(c, 'auto-mode')['outside'] = 'yes';
  },
  'a rank title past its room': (c) => {
    playbookJson(c)['outside'] = 'In the playbook, drawn in no dependency graph of its figures, '
      .repeat(3)
      .trim();
  },
  'a rank title that holds the shape of a GitHub token': (c) => {
    playbookJson(c)['outside'] = `In the playbook ${TOKEN}`;
  },
};

When('the playbook copy is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no break named ${defect}`);
  change(copyOf(this));
});

Then('the playbook view is refused, including: {}', function (reason: string) {
  const out = view(copyOf(this));
  assert.ok('reasons' in out, 'the playbook view is made');
  assert.ok(
    out.reasons.some((r) => r.includes(reason)),
    `no reason holds "${reason}":\n${out.reasons.join('\n')}`,
  );
});
