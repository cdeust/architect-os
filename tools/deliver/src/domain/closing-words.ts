// The words by which GitHub ends an issue at merge (« Linking a pull request to an issue »), read as conservatively as
// GitHub might read them (journal, §287). Its documentation does not say whether it folds Unicode, so a word is taken
// for one of them when its compatibility form in lower case, its marks set apart, is one: `ｆｉｘｅｓ`, `ＣＬＯＳＥＤ`,
// `cloſes`, `ﬁxed`, `Ⅽloses`, `𝐅𝐈𝐗𝐄𝐒`, `fíx`. And an ASCII `\b`, which a letter outside ASCII ends, bounds a closing word inside
// a longer one: `éCLOSES`, or `Kfixes` with the Kelvin sign (U+212A), whose fold `k` no closing word holds.

// The patterns are built inside functions, as in `pull-request.ts`: a literal at module level is evaluated once, and
// the mutation run would replay the whole suite for each of its mutants.

/** The words that end an issue, in lower case. */
const closing = () => /^(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)$/;

/** A word: a run of letters, marks, digits and underscores, as `\b` bounds an ASCII word. */
const words = () => /[\p{L}\p{M}\p{N}_]+/gu;

/**
 * Whether a word may end an issue once GitHub folds it. Its compatibility decomposition comes before the lower case, so
 * a capital that has no lower case of its own and decomposes to an ASCII one (`𝐅`, U+1D405) is lowered too; every form
 * NFKC then lower case would give is read, since a closing word is ASCII and NFKD sets apart each mark NFKC composes.
 */
export function closingWord(word: string): boolean {
  return closing().test(word.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, ''));
}

/** An ASCII closing word as `\b` bounds it: a letter outside ASCII ends such a word. */
const asciiWords = () => /\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b/gi;

/**
 * A text whose words that may end an issue each hold a zero-width space after their first character, and only that:
 * each closing word as an ASCII `\b` bounds it, then each word that folds to one.
 */
export function inertWords(text: string): string {
  return text
    .replace(asciiWords(), (word) => word[0] + '\u200b' + word.slice(1))
    .replace(words(), (word) => {
      if (!closingWord(word)) return word;
      const [first, ...rest] = word;
      return first + '\u200b' + rest.join('');
    });
}
