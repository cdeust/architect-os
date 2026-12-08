import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The journal of the design is its dated record: other documents, and people outside the repository, cite its sections
// by number. Once, a commit rewrote the file with its new section alone and the gate was green (journal, §58): nothing
// read the file. These steps do. docs/design/journal.md is closed at the section the feature names; each later section
// is its own file of docs/design/journal/, so that two pull requests never write the same file (journal, §145).
//
// Until section 167 such a file was named <number>-<slug>.md, and nothing but the choice of its author kept a number
// to one file: two pull requests each added a section 167 under another slug, git merged both, and main was red
// (docs/design/journal/168.md). A sealed file is never renamed, so those names stay, as the closed list below; a new
// section is <number>.md, the number alone, so that two pull requests that take one number add one path and git
// refuses to merge the second.

const TITLE = '# Journal de conception, plateforme v3 sous srt';
const DIRECTORY = 'docs/design/journal';

/** An entry of the directory of the sections: its name, and its text when it is a regular file, else null. */
type SectionFile = { name: string; text: string | null };
type Journal = { closed: string; sections: SectionFile[] };

/**
 * Every file named <number>-<slug>.md, as main held them when that form was closed: the only names of that form the
 * directory may hold, and it holds each of them. 158, 159 and 160 were never taken; 167 was taken twice, and this
 * list is the one place that carries it: no rule allows two files of one number. Nothing is ever added here.
 */
const SLUG_NAMED: readonly string[] = [
  '144-independance-de-la-revue-du-plan.md',
  '145-une-section-par-fichier.md',
  '146-resolveur-juge-son-commit-de-fusion.md',
  '147-un-seul-lieu-d-ecriture.md',
  '148-part-du-cache-et-cout-d-une-etape-acceptee.md',
  '149-preparer-un-depot-tiers.md',
  '150-borne-des-verdicts-de-la-revue-du-plan.md',
  '151-preuve-de-specimens-lisible-par-l-operateur.md',
  '152-la-cible-d-une-livraison.md',
  '153-les-diagrammes-disent-ce-que-main-tient.md',
  '154-identite-de-la-cible-et-regle-de-passe.md',
  '155-empreinte-en-lecture-seule-et-verrous-optionnels.md',
  '156-corps-externe-et-boucle-complete-hors-ligne.md',
  '157-s1-s2-fusionnees-et-apercus-tenus.md',
  '161-recus-des-ecritures-spec-et-reprise.md',
  '162-premiere-boucle-reelle-clsx.md',
  '163-admit-next.md',
  '164-hosted-lanes-25min.md',
  '165-human-plan-and-model-preset.md',
  '166-human-deliver-feature-skill.md',
  '167-livraison-preflight-et-approbation.md',
  '167-relance-et-ordre-des-empreintes.md',
];

/** `<number>-<slug>.md`: a number without a leading zero, a slug of lower-case words joined by hyphens. */
const SLUG_NAME = /^([1-9][0-9]*)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
/**
 * `<number>.md`: the number alone, without a leading zero, and nothing else. The whole name is the number: a name that
 * only starts so (`168.md.orig`) or only looks so (`168_md`, `168.MD`) would be a second path for one number, which git
 * merges: on a file system that tells cases apart, as Linux and the CI do, `168.MD` and `168.md` are two paths.
 */
const NUMBER_NAME = /^([1-9][0-9]*)\.md$/;
const HEADING = /^## (\d+)\. /gm;
/** The end of a title, dated as the sections of the closed file are: `(1er décembre 2026)`, `(29 novembre 2026)`. */
const DATED =
  /\((?:1er|[1-9]|[12][0-9]|3[01]) (?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) [0-9]{4}\)$/;

/** The numbers the names of the closed list hold, and the last of them: a new section is numbered above it. */
const SLUG_NUMBERS = new Set(SLUG_NAMED.map((name) => Number(name.slice(0, name.indexOf('-')))));
const LAST_SLUG_NUMBER = Math.max(...SLUG_NUMBERS);
/** Where a new section goes: the end of every refusal that a file put where it does not belong can meet. */
const NEW_SECTION = `a new section is ${DIRECTORY}/<number>.md, numbered above ${LAST_SLUG_NUMBER}`;

const numbersOf = (text: string): number[] => [...text.matchAll(HEADING)].map((match) => Number(match[1]));

/** What is wrong with the closed file, or null: its title first, then its sections from 1 to `closedAt` without a gap. */
function closedDefectOf(text: string, closedAt: number): string | null {
  if (!text.startsWith(`${TITLE}\n`)) return 'it does not start with its title';
  const numbers = numbersOf(text);
  if (numbers.length === 0) return 'it has no numbered section';
  const wrong = numbers.findIndex((number, index) => number !== index + 1);
  if (wrong !== -1) return `its section in position ${wrong + 1} is numbered ${numbers[wrong]}`;
  if (numbers.length === closedAt) return null;
  return `the closed journal ends at its section ${numbers.length}, not ${closedAt}: ${NEW_SECTION}`;
}

/** The number a name gives its section, as written, or what is wrong with the name. */
function numberOfName(name: string): { number: string } | string {
  if (SLUG_NAMED.includes(name)) return { number: name.slice(0, name.indexOf('-')) };
  const numbered = NUMBER_NAME.exec(name);
  if (numbered?.[1] !== undefined) {
    if (Number(numbered[1]) > LAST_SLUG_NUMBER) return { number: numbered[1] };
    return `a file named <number>.md is numbered at or below ${LAST_SLUG_NUMBER}, the last number of the files named <number>-<slug>.md: ${NEW_SECTION}`;
  }
  const slug = SLUG_NAME.exec(name);
  if (slug === null)
    return `a file of ${DIRECTORY} is not named <number>.md, its number without a leading zero: ${NEW_SECTION}`;
  const number = Number(slug[1]);
  if (number > LAST_SLUG_NUMBER)
    return `a file named <number>-<slug>.md is numbered above ${LAST_SLUG_NUMBER}, the last of the closed list of those names: ${NEW_SECTION}`;
  if (SLUG_NUMBERS.has(number))
    return `a file named <number>-<slug>.md takes a number that a name of the closed list of those names holds: ${NEW_SECTION}`;
  return `a file named <number>-<slug>.md takes a number at or below ${LAST_SLUG_NUMBER} that no name of the closed list of those names holds, and such a number is never reused: ${NEW_SECTION}`;
}

/** What is wrong with one section file, or null: its name first, then its text, whichever form its name has. */
function sectionDefectOf(section: SectionFile): string | null {
  if (section.text === null) return `an entry of ${DIRECTORY} is not a regular file`;
  const name = numberOfName(section.name);
  if (typeof name === 'string') return name;
  const heading = /^## (\d+)\. \S/.exec(section.text);
  if (heading === null) return 'a section file does not start with its heading, ## <number>. <title>';
  // Compared as written: a heading "## 0168." is not the heading of 168.md.
  if (heading[1] !== name.number)
    return 'a section file is headed with another number than the one of its name';
  if (numbersOf(section.text).length > 1) return 'a section file holds more than one numbered section';
  if (!DATED.test(section.text.slice(0, section.text.indexOf('\n'))))
    return 'a section file is not dated at the end of its title, (<day> <month> <year>)';
  return null;
}

/** What is wrong with a journal, or null. */
function defectOf(journal: Journal, closedAt: number): string | null {
  const closed = closedDefectOf(journal.closed, closedAt);
  if (closed !== null) return closed;
  for (const section of journal.sections) {
    const defect = sectionDefectOf(section);
    if (defect !== null) return defect;
  }
  const names = new Set(journal.sections.map((section) => section.name));
  if (SLUG_NAMED.some((name) => !names.has(name)))
    return `a name of the closed list of the files named <number>-<slug>.md is absent, and a section once on main is never renamed nor removed: ${NEW_SECTION}`;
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

/** A section file that is a regular file, with the number of its name. */
type Section = { name: string; text: string; number: number };

/** The first section file whose name has the given form: the lowest number, and for one number the first name. */
function firstNamed(form: RegExp, journal: Journal): Section {
  const [first] = journal.sections
    .flatMap(({ name, text }) => {
      const number = form.exec(name)?.[1];
      return number === undefined || text === null ? [] : [{ name, text, number: Number(number) }];
    })
    .sort((a, b) => a.number - b.number || a.name.localeCompare(b.name));
  assert.ok(first, `${DIRECTORY} holds no section file named ${form.source} to break`);
  return first;
}

/** `section` under another name and number, its heading renumbered with it: only its name can be wrong. */
const renumbered = (section: Section, number: number, name: string): SectionFile => ({
  name,
  text: section.text.replace(`## ${section.number}. `, `## ${number}. `),
});

/** The journal with the first section file of a form replaced by `change` of it. */
const firstAs =
  (form: RegExp, change: (section: Section) => SectionFile[]) =>
  (journal: Journal): Journal => {
    const first = firstNamed(form, journal);
    return {
      ...journal,
      sections: journal.sections.flatMap((section) =>
        section.name === first.name ? change(first) : [section],
      ),
    };
  };

/** The journal with one more entry: `added` of its first section file named by its number alone, a committed text. */
const withFile =
  (added: (section: Section) => SectionFile) =>
  (journal: Journal): Journal => ({
    ...journal,
    sections: [...journal.sections, added(firstNamed(NUMBER_NAME, journal))],
  });

/** The journal without the section file of that name. */
const without =
  (name: string) =>
  (journal: Journal): Journal => ({
    ...journal,
    sections: journal.sections.filter((section) => section.name !== name),
  });

/**
 * The five ways the text of a section file can be wrong, on the first file of each form of name. Its heading is its
 * first line: a line of text before it is a file that does not start with its heading, whatever follows.
 */
const TEXT_BROKEN = (
  [
    ['slug-named', SLUG_NAME],
    ['number-named', NUMBER_NAME],
  ] as const
).flatMap(([form, pattern]): [string, (journal: Journal) => Journal][] => [
  [
    `its first ${form} section file headed with the next number`,
    firstAs(pattern, (section) => [renumbered(section, section.number + 1, section.name)]),
  ],
  [
    `its first ${form} section file with a second numbered section`,
    firstAs(pattern, ({ name, text, number }) => [
      { name, text: `${text}\n## ${number + 1}. Une seconde section\n\nTexte.\n` },
    ]),
  ],
  [
    `its first ${form} section file with an undated title`,
    firstAs(pattern, ({ name, text }) => [{ name, text: text.replace(/ \([^)\n]*\)\n/, '\n') }]),
  ],
  [
    `its first ${form} section file without its heading`,
    firstAs(pattern, ({ name, text }) => [{ name, text: text.slice(text.indexOf('\n') + 1) }]),
  ],
  [
    `its first ${form} section file with a line of text before its heading`,
    firstAs(pattern, ({ name, text }) => [{ name, text: `Une ligne avant le titre.\n${text}` }]),
  ],
]);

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
  'a new slug-named section file numbered above the last of them': withFile((section) =>
    renumbered(section, LAST_SLUG_NUMBER + 2, `${LAST_SLUG_NUMBER + 2}-une-nouvelle-section.md`),
  ),
  'a slug-named section file numbered 159, which no slug-named file holds': withFile((section) =>
    renumbered(section, 159, '159-une-section-du-trou.md'),
  ),
  'a third slug-named section file numbered 167': withFile((section) =>
    renumbered(section, 167, '167-une-troisieme-section.md'),
  ),
  'its first slug-named section file absent': (journal) =>
    without(firstNamed(SLUG_NAME, journal).name)(journal),
  'one of its two section files numbered 167 absent': without('167-relance-et-ordre-des-empreintes.md'),
  'its first slug-named section file renamed by its number alone': firstAs(SLUG_NAME, (section) => [
    { name: `${section.number}.md`, text: section.text },
  ]),
  'its first number-named section file renumbered 167': firstAs(NUMBER_NAME, (section) => [
    renumbered(section, 167, '167.md'),
  ]),
  'its first number-named section file named with a leading zero': firstAs(NUMBER_NAME, ({ name, text }) => [
    { name: `0${name}`, text },
  ]),
  'its first number-named section file named without its number': firstAs(NUMBER_NAME, ({ text }) => [
    { name: 'une-section.md', text },
  ]),
  'its first number-named section file with a suffix after .md': firstAs(NUMBER_NAME, ({ name, text }) => [
    { name: `${name}.orig`, text },
  ]),
  'its first number-named section file with another character for its dot': firstAs(
    NUMBER_NAME,
    ({ text, number }) => [{ name: `${number}_md`, text }],
  ),
  'its first number-named section file with its extension in capitals': firstAs(
    NUMBER_NAME,
    ({ text, number }) => [{ name: `${number}.MD`, text }],
  ),
  'its first number-named section file headed with its number after a zero': firstAs(
    NUMBER_NAME,
    ({ name, text, number }) => [{ name, text: text.replace(`## ${number}. `, `## 0${number}. `) }],
  ),
  ...Object.fromEntries(TEXT_BROKEN),
  'a directory among its section files': (journal) => ({
    ...journal,
    sections: [...journal.sections, { name: '999.md', text: null }],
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
