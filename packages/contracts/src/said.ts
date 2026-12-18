// The words of the host on a page, kept apart from the values it shows, by their type (journal, §287). Deliver makes
// inert each closing word of a value, and only of a value: a value is a text a session wrote, quoted in a block, or a
// value of the step in a code span. That holds only if no value enters the words of the host. So the words of the host
// have a type, `Said`, that only three things make: the literal parts of a `say` template in the host's source, the
// form whose words the host reads (`worded`, where it is parsed), and the layout functions that put a value in a code
// span (`codeSpan`, `commandLine`, `inWords`) or say a number (`duration`). A free string, a value of the step among
// them, is not one: `host(['- ' + name])` does not compile (`features/steps/said.ts`). A line of a quoted text has its
// own type, `Quoted`, that only `textBlock` makes: a line of a page is one or the other (`PageLine`).

declare const said: unique symbol;
declare const quoted: unique symbol;

/** A text of the host on a page: its own words, and values only in code spans. */
export type Said = string & { readonly [said]: true };

/** A line of a text the page quotes, as `textBlock` lays it out: four spaces in or more, or empty. */
export type Quoted = string & { readonly [quoted]: true };

/**
 * Words of the host, written in its source: the literal parts of the template, and between them texts of the host
 * already (a code span, a duration, words of the form) or numbers, which hold no word.
 */
export function say(parts: TemplateStringsArray, ...values: readonly (Said | number)[]): Said {
  return parts.reduce((text, part, index) => text + String(values[index - 1]) + part) as Said;
}

/** Texts of the host joined by words of the host. */
export function joined(texts: readonly Said[], separator: Said): Said {
  return texts.join(separator) as Said;
}

/**
 * A value whose every free text is words of the host: the form the host reads its words from, once parsed. A text of a
 * closed set (a key of a part) keeps its own type: it is never said.
 */
export type Worded<T> = T extends string
  ? string extends T
    ? Said
    : T
  : T extends readonly (infer Item)[]
    ? readonly Worded<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: Worded<T[Key]> }
      : T;

/** The words of a form the host has parsed against its schema, as words of the host: the one place they become so. */
export function worded<T>(form: T): Worded<T> {
  return form as Worded<T>;
}
