import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

/**
 * `<number>-<slug>.md`: a number without a leading zero, a slug of lower-case words joined by hyphens. A name of this
 * form outside the list is refused with what its number says, which tells its author why it cannot stay (above the
 * list, a number the list holds, a number never taken); any other name is refused as not named `<number>.md`. Each
 * bound keeps a name that only resembles the form out of those reasons: the start anchor and the first digit `[1-9]`
 * a name before its number (`0144-…`, a prefix), the end anchor a name after `.md` (`….md.orig`), the escaped dot any
 * other character there (`…_md`), and the case a name in capitals (`….MD`), a second path for the same number on the
 * file systems of Linux and of the CI.
 */
const SLUG_NAME = /^([1-9][0-9]*)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
/**
 * `<number>.md`: the number alone, without a leading zero, and nothing else. The whole name is the number: a name that
 * only starts so (`168.md.orig`) or only looks so (`168_md`, `168.MD`) would be a second path for one number, which git
 * merges: on a file system that tells cases apart, as Linux and the CI do, `168.MD` and `168.md` are two paths.
 */
const NUMBER_NAME = /^([1-9][0-9]*)\.md$/;
/** A numbered section: `## <number>. ` at the start of a line, never inside one, as in a subsection `### 2. `. */
const HEADING = /^## (\d+)\. /gm;
/**
 * The end of a title, dated as the sections of the closed file are: `(1er décembre 2026)`, `(29 novembre 2026)`, a day
 * from 1 to 31. At the end: a date followed by more text is not the end of its title.
 */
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
  // One space after the number, then the title: `## 168.  Titre` is not the heading of a section.
  const heading = /^## (\d+)\. \S/.exec(section.text);
  if (heading === null) return 'a section file does not start with its heading, ## <number>. <title>';
  // Compared as written: a heading "## 0168." is not the heading of 168.md.
  if (heading[1] !== name.number)
    return 'a section file is headed with another number than the one of its name';
  if (numbersOf(section.text).length > 1) return 'a section file holds more than one numbered section';
  // The date is read on the first line alone, its title, whether a line break ends it or not: cut at the index of a
  // line break, a file without one would lose its last character, and a title dated at its end would not be dated.
  const [title = ''] = section.text.split('\n', 1);
  if (!DATED.test(title))
    return 'a section file is not dated at the end of its title, (<day> <month> <year>)';
  return null;
}

/**
 * What is wrong with a journal, or null. Its section files are judged in the order of their names, compared by code
 * unit: of several defects, the one named is the same whatever order a file system lists them in, and whatever the
 * locale of the host.
 */
function defectOf(journal: Journal, closedAt: number): string | null {
  const closed = closedDefectOf(journal.closed, closedAt);
  if (closed !== null) return closed;
  for (const section of [...journal.sections].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const defect = sectionDefectOf(section);
    if (defect !== null) return defect;
  }
  const names = new Set(journal.sections.map((section) => section.name));
  if (SLUG_NAMED.some((name) => !names.has(name)))
    return `a name of the closed list of the files named <number>-<slug>.md is absent, and a section once on main is never renamed nor removed: ${NEW_SECTION}`;
  return null;
}

/** The journal under `root`: the closed file, and every entry of the directory of the sections, links included. */
function read(root: string): Journal {
  const directory = join(root, DIRECTORY);
  return {
    closed: readFileSync(join(root, 'docs', 'design', 'journal.md'), 'utf8'),
    // A link is never read, wherever it points: the section is the entry git tracks, and a link is not a section.
    sections: readdirSync(directory, { withFileTypes: true }).map((entry) => ({
      name: entry.name,
      text: entry.isFile() ? readFileSync(join(directory, entry.name), 'utf8') : null,
    })),
  };
}

/** The journal as committed. */
const committed = (): Journal => read(ROOT);

/** The text of a journal from its first section numbered `from` on. */
const from = (text: string, number: number): string => text.slice(text.indexOf(`\n## ${number}. `) + 1);

/** The journal with its closed file changed. */
const closedAs =
  (change: (text: string) => string) =>
  (journal: Journal): Journal => ({ ...journal, closed: change(journal.closed) });

/** A section file that is a regular file, with the number of its name. */
type Section = { name: string; text: string; number: number };

/** The two forms of the name of a section file: a name of the closed list, or the number alone. */
type Form = 'slug-named' | 'number-named';

/**
 * The first section file of a form: the lowest number, and for one number the first name. It is chosen by the closed
 * list alone, never by the patterns the verifier holds, so that a change to one of those patterns changes the verdict
 * on a copy and never the copy: in the committed journal, a file outside the list is named by its number alone.
 */
function firstNamed(form: Form, journal: Journal): Section {
  const [first] = journal.sections
    .flatMap(({ name, text }) => {
      if (text === null || SLUG_NAMED.includes(name) !== (form === 'slug-named')) return [];
      const number = form === 'slug-named' ? name.slice(0, name.indexOf('-')) : name.slice(0, -'.md'.length);
      return [{ name, text, number: Number(number) }];
    })
    .sort((a, b) => a.number - b.number || (a.name < b.name ? -1 : 1));
  assert.ok(first, `${DIRECTORY} holds no ${form} section file to break`);
  return first;
}

/** `section` under another name and number, its heading renumbered with it: only its name can be wrong. */
const renumbered = (section: Section, number: number, name: string): { name: string; text: string } => ({
  name,
  text: section.text.replace(`## ${section.number}. `, `## ${number}. `),
});

/** The journal with the first section file of a form replaced by `change` of it. */
const firstAs =
  (form: Form, change: (section: Section) => SectionFile[]) =>
  (journal: Journal): Journal => {
    const first = firstNamed(form, journal);
    return {
      ...journal,
      sections: journal.sections.flatMap((section) =>
        section.name === first.name ? change(first) : [section],
      ),
    };
  };

/** The journal with more entries at the end: `added` of its first section file named by its number alone. */
const withFiles =
  (added: (section: Section) => SectionFile[]) =>
  (journal: Journal): Journal => ({
    ...journal,
    sections: [...journal.sections, ...added(firstNamed('number-named', journal))],
  });

/** The journal with one more entry at the end: `added` of its first section file named by its number alone. */
const withFile = (added: (section: Section) => SectionFile) => withFiles((section) => [added(section)]);

/** The journal without the section file of that name. */
const without =
  (name: string) =>
  (journal: Journal): Journal => ({
    ...journal,
    sections: journal.sections.filter((section) => section.name !== name),
  });

/** The first line of a text, its title, whether a line break ends it or not. */
const titleOf = (text: string): string => {
  const [title = ''] = text.split('\n', 1);
  return title;
};

/** The text of a section with `added` at the end of its first line, its title. */
const titleEndedWith = (text: string, added: string): string => {
  const title = titleOf(text);
  return `${title}${added}${text.slice(title.length)}`;
};

/**
 * The ten ways the text of a section file can be wrong, on the first file of each form of name. Its heading is its
 * first line: a line of text before it is a file that does not start with its heading, whatever follows; and it is
 * `## `, two hashes: a heading `### ` is a subsection, not the heading of a section.
 */
const TEXT_BROKEN = (['slug-named', 'number-named'] as const).flatMap(
  (form): [string, (journal: Journal) => Journal][] => [
    [
      `its first ${form} section file headed with the next number`,
      firstAs(form, (section) => [renumbered(section, section.number + 1, section.name)]),
    ],
    [
      `its first ${form} section file with a second numbered section`,
      firstAs(form, ({ name, text, number }) => [
        { name, text: `${text}\n## ${number + 1}. Une seconde section\n\nTexte.\n` },
      ]),
    ],
    [
      `its first ${form} section file with an undated title`,
      firstAs(form, ({ name, text }) => [{ name, text: text.replace(/ \([^)\n]*\)\n/, '\n') }]),
    ],
    [
      `its first ${form} section file with the month of its date in capitals`,
      firstAs(form, ({ name, text }) => [
        {
          name,
          text: text.replace(
            / \(([^ )\n]+) ([^ )\n]+) ([^)\n]+)\)\n/,
            (_, day: string, month: string, year: string) => ` (${day} ${month.toUpperCase()} ${year})\n`,
          ),
        },
      ]),
    ],
    [
      `its first ${form} section file with its date followed by more text`,
      firstAs(form, ({ name, text }) => [{ name, text: titleEndedWith(text, ' et la suite') }]),
    ],
    [
      `its first ${form} section file without its heading`,
      firstAs(form, ({ name, text }) => [{ name, text: text.slice(titleOf(text).length + 1) }]),
    ],
    [
      `its first ${form} section file with a line of text before its heading`,
      firstAs(form, ({ name, text }) => [{ name, text: `Une ligne avant le titre.\n${text}` }]),
    ],
    [
      `its first ${form} section file headed with another character than a dot after its number`,
      firstAs(form, ({ name, text, number }) => [
        { name, text: text.replace(`## ${number}. `, `## ${number}) `) },
      ]),
    ],
    [
      `its first ${form} section file with two spaces after the number of its heading`,
      firstAs(form, ({ name, text, number }) => [
        { name, text: text.replace(`## ${number}. `, `## ${number}.  `) },
      ]),
    ],
    [
      `its first ${form} section file headed with three hashes`,
      firstAs(form, ({ name, text, number }) => [
        { name, text: text.replace(`## ${number}. `, `### ${number}. `) },
      ]),
    ],
  ],
);

/**
 * The copies of the committed journal the feature reads, each named by what it changes: broken copies, each refused
 * for one reason, and copies that keep every rule, each accepted where a looser or stricter verifier would not be.
 */
const COPIES: Record<string, (journal: Journal, closedAt: number) => Journal> = {
  'only its last two sections': closedAs((text) => `\n${from(text, numbersOf(text).length - 1)}`),
  'its title, then its sections from the second on': closedAs((text) => `${TITLE}\n\n${from(text, 2)}`),
  'its third section missing': closedAs(
    (text) => text.slice(0, text.indexOf('\n## 3. ') + 1) + from(text, 4),
  ),
  'its second section twice': closedAs((text) => text.slice(0, text.indexOf('\n## 3. ') + 1) + from(text, 2)),
  'no section at all': closedAs(() => `${TITLE}\n\nNothing yet.\n`),
  'another title': closedAs((text) => text.replace(TITLE, '# Journal')),
  'its title followed by more text': closedAs((text) => text.replace(TITLE, `${TITLE}, et la suite`)),
  'its first section alone': closedAs((text) => text.slice(0, text.indexOf('\n## 2. ') + 1)),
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
  'a slug-named section file numbered 170 with one word, az09': withFile((section) =>
    renumbered(section, 170, '170-az09.md'),
  ),
  'a slug-named section file numbered 170 with the words a, az09 and b': withFile((section) =>
    renumbered(section, 170, '170-a-az09-b.md'),
  ),
  'a slug-named section file numbered 9': withFile((section) => renumbered(section, 9, '9-une-section.md')),
  'a file numbered 170 with an empty first word': withFile((section) =>
    renumbered(section, 170, '170--une.md'),
  ),
  'a file numbered 170 with an empty last word': withFile((section) =>
    renumbered(section, 170, '170-une-.md'),
  ),
  'a file numbered 170 with a capital in its first word': withFile((section) =>
    renumbered(section, 170, '170-Une.md'),
  ),
  'a file numbered 170 with a capital in its second word': withFile((section) =>
    renumbered(section, 170, '170-une-Deux.md'),
  ),
  'a file numbered 170 with an underscore between its two words': withFile((section) =>
    renumbered(section, 170, '170-une_deux.md'),
  ),
  'its first slug-named section file absent': (journal) =>
    without(firstNamed('slug-named', journal).name)(journal),
  'one of its two section files numbered 167 absent': without('167-relance-et-ordre-des-empreintes.md'),
  'its first slug-named section file renamed by its number alone': firstAs('slug-named', (section) => [
    { name: `${section.number}.md`, text: section.text },
  ]),
  'its first slug-named section file named with a leading zero': firstAs('slug-named', ({ name, text }) => [
    { name: `0${name}`, text },
  ]),
  'its first slug-named section file with a suffix after .md': firstAs('slug-named', ({ name, text }) => [
    { name: `${name}.orig`, text },
  ]),
  'its first slug-named section file with another character for its dot': firstAs(
    'slug-named',
    ({ name, text }) => [{ name: `${name.slice(0, -'.md'.length)}_md`, text }],
  ),
  'its first slug-named section file with its extension in capitals': firstAs(
    'slug-named',
    ({ name, text }) => [{ name: `${name.slice(0, -'.md'.length)}.MD`, text }],
  ),
  'its first number-named section file renumbered 167': firstAs('number-named', (section) => [
    renumbered(section, 167, '167.md'),
  ]),
  'its first number-named section file renumbered 9': firstAs('number-named', (section) => [
    renumbered(section, 9, '9.md'),
  ]),
  'its first number-named section file headed without its number': firstAs(
    'number-named',
    ({ name, text, number }) => [{ name, text: text.replace(`## ${number}. `, '## . ') }],
  ),
  'its first number-named section file headed with a number of one digit': firstAs(
    'number-named',
    ({ name, text, number }) => [{ name, text: text.replace(`## ${number}. `, '## 9. ') }],
  ),
  'its first number-named section file named with a leading zero': firstAs(
    'number-named',
    ({ name, text }) => [{ name: `0${name}`, text }],
  ),
  'its first number-named section file named without its number': firstAs('number-named', ({ text }) => [
    { name: 'une-section.md', text },
  ]),
  'its first number-named section file with a suffix after .md': firstAs('number-named', ({ name, text }) => [
    { name: `${name}.orig`, text },
  ]),
  'its first number-named section file with another character for its dot': firstAs(
    'number-named',
    ({ text, number }) => [{ name: `${number}_md`, text }],
  ),
  'its first number-named section file with its extension in capitals': firstAs(
    'number-named',
    ({ text, number }) => [{ name: `${number}.MD`, text }],
  ),
  'its first number-named section file headed with its number after a zero': firstAs(
    'number-named',
    ({ name, text, number }) => [{ name, text: text.replace(`## ${number}. `, `## 0${number}. `) }],
  ),
  'its first number-named section file with an undated title and a later line ended by a date': firstAs(
    'number-named',
    ({ name, text }) => [
      {
        name,
        text: `${text.replace(/ \([^)\n]*\)\n/, '\n')}\nUne ligne qui finit par une date (8 décembre 2026)\n`,
      },
    ],
  ),
  ...Object.fromEntries(TEXT_BROKEN),
  'a directory among its section files': (journal) => ({
    ...journal,
    sections: [...journal.sections, { name: '999.md', text: null }],
  }),
  'a directory, then a file whose name sorts before it and is in capitals, among its section files':
    withFiles(({ text, number }) => [
      { name: '999.md', text: null },
      { name: `${number}.MD`, text },
    ]),
  // By code unit `B` sorts before `a`; a dictionary, the order of `localeCompare`, puts `a` first.
  'a directory B.md, then a file a.md, which sorts after it by code unit and before it in a dictionary, among its section files':
    withFiles(({ text }) => [
      { name: 'B.md', text: null },
      { name: 'a.md', text },
    ]),
  'its first number-named section file with a numbered subsection, ### 2.': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: `${text}\n### 2. Une sous-partie\n\nTexte.\n` }],
  ),
  'its first number-named section file with a line "## 2) " that is not a numbered section': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: `${text}\n## 2) Une étape\n\nTexte.\n` }],
  ),
  'its first number-named section file with a line "## . " that is not a numbered section': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: `${text}\n## . Une partie\n\nTexte.\n` }],
  ),
  'its first number-named section file with a line "## A. " that is not a numbered section': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: `${text}\n## A. Une partie\n\nTexte.\n` }],
  ),
  'its first number-named section file with a line "## 2.Une" that is not a numbered section': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: `${text}\n## 2.Une partie\n\nTexte.\n` }],
  ),
  'its first number-named section file with a dot in its title before its date': firstAs(
    'number-named',
    ({ name, text, number }) => [{ name, text: text.replace(`## ${number}. `, `## ${number}. Titre. `) }],
  ),
  // Its title alone, without a line break at its end: the date is read on the first line, whether a line break ends it.
  'its first number-named section file reduced to its heading, without a line break at its end': firstAs(
    'number-named',
    ({ name, text }) => [{ name, text: titleOf(text) }],
  ),
  'its first number-named section file renumbered 170': firstAs('number-named', (section) => [
    renumbered(section, 170, '170.md'),
  ]),
  // Above 2^53, a number is no longer exact: the number of the name is compared as written, never as a number.
  'its first number-named section file renumbered 9007199254740993': firstAs(
    'number-named',
    ({ text, number }) => [
      { name: '9007199254740993.md', text: text.replace(`## ${number}. `, '## 9007199254740993. ') },
    ],
  ),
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

When('a copy of the committed journal is read with {}', function (change: string) {
  const copyOf = COPIES[change];
  assert.ok(copyOf, `no copy named "${change}"`);
  const closedAt = stored<number>(this, 'journal-closed-at');
  const copy = copyOf(committed(), closedAt);
  assert.notDeepEqual(copy, committed(), 'the copy is the journal itself');
  this.state['journal-defect'] = defectOf(copy, closedAt);
});

When(
  'a copy of the committed journal is written to disk with a link named 999.md to a well-formed section 999, and read',
  function () {
    const closedAt = stored<number>(this, 'journal-closed-at');
    const journal = committed();
    const root = mkdtempSync(join(tmpdir(), 'aos-journal-'));
    try {
      const directory = join(root, DIRECTORY);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(root, 'docs', 'design', 'journal.md'), journal.closed);
      for (const { name, text } of journal.sections)
        if (text !== null) writeFileSync(join(directory, name), text);
      const target = renumbered(firstNamed('number-named', journal), 999, '999.md');
      writeFileSync(join(root, 'docs', 'design', 'section-999.md'), target.text);
      symlinkSync(join('..', 'section-999.md'), join(directory, '999.md'));
      const copy = read(root);
      // The same tree with the target of the link in its place is accepted: only the link is wrong.
      const linked = copy.sections.map((section) => (section.name === '999.md' ? target : section));
      assert.equal(defectOf({ ...copy, sections: linked }, closedAt), null);
      this.state['journal-defect'] = defectOf(copy, closedAt);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

When(
  'the title of the first number-named section file of a copy of the committed journal is dated {string}',
  function (date: string) {
    const closedAt = stored<number>(this, 'journal-closed-at');
    const copy = firstAs('number-named', ({ name, text }) => [
      { name, text: text.replace(/ \([^)\n]*\)\n/, ` ${date}\n`) },
    ])(committed());
    assert.notDeepEqual(copy, committed(), 'the copy is the journal itself');
    this.state['journal-defect'] = defectOf(copy, closedAt);
  },
);

Then('that copy of the journal is refused, because {string}', function (reason: string) {
  assert.equal(this.state['journal-defect'], reason);
});
