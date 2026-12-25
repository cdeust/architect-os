import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { BandsRefusal } from '../../src/domain/bands.js';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { InMemoryFiles } from '../../src/infrastructure/in-memory-files.js';
import { committed } from './bands-files.js';
import { Given, REPOSITORY, Then, When } from './support.js';

const holding = (path: string, text: string): InMemoryFiles => {
  const files = new InMemoryFiles();
  files.write(path, text);
  return files;
};

Then('each answer of these programs is found from its cells:', (programs: DataTable) => {
  const found = programs.hashes().map(({ program }) => {
    const decide = decisionsOf(new FsFiles(REPOSITORY), program!);
    const lines = committed(`rattle/tables/${program!}.tsv`).trimEnd().split('\n');
    const rows = lines.map((line) => line.split('\t'));
    const titles = rows.filter((row) => row.at(-1) === 'answer');
    const answers = titles.flatMap(([name, ...title]) =>
      rows
        .filter((row) => row[0] === name && row.at(-1) !== 'answer')
        .map((row) => {
          const facts = title.slice(0, -1).map((fact, cell) => [fact, row[cell + 1] === '1'] as const);
          assert.equal(decide(name!, Object.fromEntries(facts)), row.at(-1));
          return row.slice(0, -1).join(' ');
        }),
    );
    return [program, String(titles.length), String(new Set(answers).size)];
  });
  assert.deepEqual(found, programs.rows());
});

Given('a table that holds:', function (text: string) {
  this.state['decide'] = decisionsOf(holding('rattle/tables/held.tsv', `${text}\n`), 'held');
});
When(/^the decision "(.+)" of (.+) is taken$/, function (name: string, cells: string) {
  const decide = this.state['decide'] as ReturnType<typeof decisionsOf>;
  const facts = cells.split(' ').map((cell) => cell.split(':'));
  this.state['taken'] = () =>
    decide(name, Object.fromEntries(facts.map(([fact, value]) => [fact, value === '1'])));
});
Then(/^the answer is "(.+)"$/, function (answer: string) {
  assert.equal((this.state['taken'] as () => string)(), answer);
});
Then(/^it is refused as "(DECISION_UNKNOWN: .+)"$/, function (message: string) {
  assert.throws(this.state['taken'] as () => string, { constructor: BandsRefusal, message });
});
Then('an error that is no refusal goes out of the reader as it is', () => {
  const decide = decisionsOf(holding('rattle/tables/held.tsv', 'turn\tended\tanswer\n'), 'held');
  const defect = new Error('a defect');
  const facts = {
    get ended(): boolean {
      throw defect;
    },
  };
  assert.throws(
    () => decide('turn', facts),
    (error) => error === defect,
  );
});
Then('the table of the program {string} is refused as {string}', (program: string, message: string) => {
  assert.throws(() => decisionsOf(new InMemoryFiles(), program), { constructor: BandsRefusal, message });
});
