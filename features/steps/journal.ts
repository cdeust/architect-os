import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The journal of the design is its dated record: other documents, and people outside the repository, cite its sections
// by number. Once, a commit rewrote the file with its new section alone and the gate was green (journal, §58): nothing
// read the file. These steps do. docs/design/journal.md is closed at the section the feature names; each later section
// is its own file of docs/design/journal/, so that two pull requests never write the same file (journal, §145).

const TITLE = '# Journal de conception, plateforme v3 sous srt';
const DIRECTORY = 'docs/design/journal';

/** An entry of the directory of the sections: its name, and its text when it is a regular file, else null. */
type SectionFile = { name: string; text: string | null };
type Journal = { closed: string; sections: SectionFile[] };

/** `<number>-<slug>.md`: a number without a leading zero, a slug of lower-case words joined by hyphens. */
const SECTION_NAME = /^([1-9][0-9]*)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const HEADING = /^## (\d+)\. /gm;
/** The end of a title, dated as the sections of the closed file are: `(1er décembre 2026)`, `(29 novembre 2026)`. */
const DATED =
  /\((?:1er|[1-9]|[12][0-9]|3[01]) (?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) [0-9]{4}\)$/;

const numbersOf = (text: string): number[] => [...text.matchAll(HEADING)].map((match) => Number(match[1]));

/** What is wrong with the closed file, or null: its title first, then its sections from 1 to `closedAt` without a gap. */
function closedDefectOf(text: string, closedAt: number): string | null {
  if (!text.startsWith(`${TITLE}\n`)) return 'it does not start with its title';
  const numbers = numbersOf(text);
  if (numbers.length === 0) return 'it has no numbered section';
  const wrong = numbers.findIndex((number, index) => number !== index + 1);
  if (wrong !== -1) return `its section in position ${wrong + 1} is numbered ${numbers[wrong]}`;
  if (numbers.length === closedAt) return null;
  return `the closed journal ends at its section ${numbers.length}, not ${closedAt}: a new section is its own file, ${DIRECTORY}/<number>-<slug>.md`;
}

/** What is wrong with one section file, or null; its number when it is right. */
function sectionDefectOf(section: SectionFile, closedAt: number): string | number {
  if (section.text === null) return `an entry of ${DIRECTORY} is not a regular file`;
  const name = SECTION_NAME.exec(section.name);
  if (name === null) return `a file of ${DIRECTORY} is not named <number>-<slug>.md`;
  const number = Number(name[1]);
  if (number <= closedAt)
    return `a section file is numbered at or below ${closedAt}, a section of the closed journal`;
  const heading = /^## (\d+)\. \S/.exec(section.text);
  if (heading === null) return 'a section file does not start with its heading, ## <number>. <title>';
  if (Number(heading[1]) !== number)
    return 'a section file is headed with another number than the one of its name';
  if (numbersOf(section.text).length > 1) return 'a section file holds more than one numbered section';
  if (!DATED.test(section.text.slice(0, section.text.indexOf('\n'))))
    return 'a section file is not dated at the end of its title, (<day> <month> <year>)';
  return number;
}

/** What is wrong with a journal, or null. */
function defectOf(journal: Journal, closedAt: number): string | null {
  const closed = closedDefectOf(journal.closed, closedAt);
  if (closed !== null) return closed;
  const numbers = new Set<number>();
  for (const section of journal.sections) {
    const verdict = sectionDefectOf(section, closedAt);
    if (typeof verdict === 'string') return verdict;
    if (numbers.has(verdict)) return 'two section files hold the same number';
    numbers.add(verdict);
  }
  return null;
}

/** The journal as committed: the closed file, and every entry of the directory of the sections, links included. */
function committed(): Journal {
  const directory = join(ROOT, DIRECTORY);
  return {
    closed: readFileSync(join(ROOT, 'docs', 'design', 'journal.md'), 'utf8'),
    sections: readdirSync(directory, { withFileTypes: true })
      .map((entry) => ({
        name: entry.name,
        text: entry.isFile() ? readFileSync(join(directory, entry.name), 'utf8') : null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** The text of a journal from its first section numbered `from` on. */
const from = (text: string, number: number): string => text.slice(text.indexOf(`\n## ${number}. `) + 1);

/** The journal with its closed file changed. */
const closedAs =
  (change: (text: string) => string) =>
  (journal: Journal): Journal => ({ ...journal, closed: change(journal.closed) });

/** The journal with its first section file replaced by `change` of it. */
const firstAs =
  (change: (section: { name: string; text: string; number: number }, closedAt: number) => SectionFile[]) =>
  (journal: Journal, closedAt: number): Journal => {
    const [first, ...rest] = journal.sections;
    assert.ok(first?.text, `${DIRECTORY} holds no section file to break`);
    const number = Number(SECTION_NAME.exec(first.name)?.[1]);
    return {
      ...journal,
      sections: [...change({ name: first.name, text: first.text, number }, closedAt), ...rest],
    };
  };

/** The slug of a section file name, `.md` included. */
const slugOf = (name: string): string => name.slice(name.indexOf('-') + 1);

const BROKEN: Record<string, (journal: Journal, closedAt: number) => Journal> = {
  'only its last two sections': closedAs((text) => `\n${from(text, numbersOf(text).length - 1)}`),
  'its title, then its sections from the second on': closedAs((text) => `${TITLE}\n\n${from(text, 2)}`),
  'its third section missing': closedAs(
    (text) => text.slice(0, text.indexOf('\n## 3. ') + 1) + from(text, 4),
  ),
  'its second section twice': closedAs((text) => text.slice(0, text.indexOf('\n## 3. ') + 1) + from(text, 2)),
  'no section at all': closedAs(() => `${TITLE}\n\nNothing yet.\n`),
  'another title': closedAs((text) => text.replace(TITLE, '# Journal')),
  'a section appended to the closed file': (journal, closedAt) =>
    closedAs((text) => `${text}\n## ${closedAt + 1}. Une section ajoutée à la fin\n\nTexte.\n`)(journal),
  'its first section file headed with the next number': firstAs(({ name, text, number }) => [
    { name, text: text.replace(`## ${number}. `, `## ${number + 1}. `) },
  ]),
  'its first section file twice, under another slug': firstAs((section) => [
    section,
    { name: `${section.number}-une-autre-section.md`, text: section.text },
  ]),
  'its first section file renumbered as the last closed section': firstAs(
    ({ name, text, number }, closedAt) => [
      { name: `${closedAt}-${slugOf(name)}`, text: text.replace(`## ${number}. `, `## ${closedAt}. `) },
    ],
  ),
  'its first section file named without its number': firstAs(({ name, text }) => [
    { name: slugOf(name), text },
  ]),
  'its first section file named with a leading zero': firstAs(({ name, text }) => [
    { name: `0${name}`, text },
  ]),
  'its first section file with a second numbered section': firstAs(({ name, text, number }) => [
    { name, text: `${text}\n## ${number + 1}. Une seconde section\n\nTexte.\n` },
  ]),
  'its first section file with an undated title': firstAs(({ name, text }) => [
    { name, text: text.replace(/ \([^)\n]*\)\n/, '\n') },
  ]),
  'its first section file without its heading': firstAs(({ name, text }) => [
    { name, text: text.slice(text.indexOf('\n') + 1) },
  ]),
  'a directory among its section files': (journal) => ({
    ...journal,
    sections: [...journal.sections, { name: '999-un-dossier.md', text: null }],
  }),
};

Given('the journal of the design, closed at its section {int}', function (closedAt: number) {
  this.state['journal-closed-at'] = closedAt;
});

When('the committed journal is read', function () {
  this.state['journal-defect'] = defectOf(committed(), stored<number>(this, 'journal-closed-at'));
});

Then('the journal is accepted', function () {
  assert.equal(this.state['journal-defect'], null);
});

When('a copy of the committed journal is read with {}', function (defect: string) {
  const breakIt = BROKEN[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const closedAt = stored<number>(this, 'journal-closed-at');
  const copy = breakIt(committed(), closedAt);
  assert.notDeepEqual(copy, committed(), 'the copy is the journal itself');
  this.state['journal-defect'] = defectOf(copy, closedAt);
});

Then('that copy of the journal is refused, because {string}', function (reason: string) {
  assert.equal(this.state['journal-defect'], reason);
});
