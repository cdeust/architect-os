// The words by which GitHub ends an issue at merge (« Linking a pull request to an issue »), read as conservatively as
// GitHub might read them (journal, §287). Its documentation does not say whether it folds Unicode, so a word is taken
// for one of them when its compatibility form in lower case, its marks set apart, is one: `ｆｉｘｅｓ`, `ＣＬＯＳＥＤ`,
// `cloſes`, `ﬁxed`, `Ⅽloses`, `𝐅𝐈𝐗𝐄𝐒`, `fíx`. And an ASCII `\b`, which a letter outside ASCII ends, bounds a closing word inside
// a longer one: `éCLOSES`, or `Kfixes` with the Kelvin sign (U+212A), whose fold `k` no closing word holds.
// A word is cut by what each character decomposes to, not by its category: `ⓕixes` and `🄵IXES` are words, though
// `ⓕ` and `🄵` are symbols. The space goes after the first character that carries a letter or a digit, never after a mark
// or an accent the word opens with (`◌́ｆｉｘｅｓ`, `´ｆｉｘｅｓ`): GitHub would read the word that follows the space whole.
// Deliver applies `inertWords` to every text it sends to GitHub, whole (journal, §287): that is where no closing word
// can pass, whatever wrote it.

// The patterns are built inside functions, as in `pull-request.ts`: a literal at module level is evaluated once, and
// the mutation run would replay the whole suite for each of its mutants.

/** The words that end an issue, in lower case. */
const closing = () => /^(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)$/;

/**
 * Whether a character is of a word: its compatibility decomposition holds a letter, a mark, a digit or `_`, whatever
 * its own category. `ⓕ` (U+24D5) and `🄵` (U+1F135) are symbols, not letters, and decompose to `f` and `F`.
 */
const wordCharacter = (character: string) => /[\p{L}\p{M}\p{N}_]/u.test(character.normalize('NFKD'));

/** A text, each of its words, a longest run of word characters, given to `change`; what stands between, as it is. */
function eachWord(text: string, change: (word: string) => string): string {
  let shown = '';
  let word = '';
  for (const character of text) {
    if (wordCharacter(character)) word += character;
    else {
      shown += change(word) + character;
      word = '';
    }
  }
  return shown + change(word);
}

/**
 * Whether a word may end an issue once GitHub folds it. Its compatibility decomposition comes before the lower case, so
 * a capital that has no lower case of its own and decomposes to an ASCII one (`𝐅`, U+1D405) is lowered too; every form
 * NFKC then lower case would give is read, since a closing word is ASCII and NFKD sets apart each mark NFKC composes.
 * What is neither a letter, a digit nor `_` once decomposed is set apart too: a spacing accent (`´`, U+00B4) decomposes
 * to a space and a mark, and the word after that space could close an issue.
 */
export function closingWord(word: string): boolean {
  return closing().test(
    word
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_]/gu, ''),
  );
}

/** Whether a character carries a letter or a digit once decomposed: neither a mark nor an accent alone. */
const lettered = (character: string) => /[\p{L}\p{N}]/u.test(character.normalize('NFKD'));

/** A word with a zero-width space after its first character that carries a letter or a digit. */
function spaced(word: string): string {
  const characters = [...word];
  const first = characters.findIndex(lettered);
  return [...characters.slice(0, first + 1), '\u200b', ...characters.slice(first + 1)].join('');
}

/** An ASCII closing word as `\b` bounds it: a letter outside ASCII ends such a word. */
const asciiWords = () => /\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b/gi;

/**
 * A text whose words that may end an issue each hold a zero-width space after their first letter, and only that: each
 * closing word as an ASCII `\b` bounds it, then each word that folds to one.
 */
export function inertWords(text: string): string {
  return eachWord(
    text.replace(asciiWords(), (word) => word[0] + '\u200b' + word.slice(1)),
    (word) => (closingWord(word) ? spaced(word) : word),
  );
}

/**
 * An address already encoded (`encodeURIComponent`), ASCII only, its closing words broken by the encoding of their first
 * letter (`c`, `f`, `r` and their capitals are two digits in hexadecimal), which a browser reads back as that letter: `inertWords` then finds no closing word in it to change, and the
 * link stays whole.
 */
export function inertAddress(encoded: string): string {
  return encoded.replace(asciiWords(), (word) => `%${word.charCodeAt(0).toString(16)}${word.slice(1)}`);
}
