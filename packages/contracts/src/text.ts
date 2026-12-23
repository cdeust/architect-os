import { z } from 'zod';

/**
 * What a person cannot read as written (journal, §282): a control, a format character (bidirectional, zero width), a
 * lone surrogate, a private use or unassigned code point (as the Unicode of the running Node knows it), a line or
 * paragraph separator, a default-ignorable code point (fillers such as U+3164 and U+034F, variation selectors U+FE00 to
 * U+FE0F and U+E0100 to U+E01EF, the emoji presentation selector U+FE0F included) and the blank Braille pattern U+2800.
 * The one class of the repository. A text a model or a person wrote that holds one is refused where it is read
 * (`readableText`, `readableLine`). The relays that use the class show each as its escape: `quoted` of
 * packages/sandbox (the next pass, the commit of a pass, the skills of a target, a claim, the reflection), `visible` of
 * the Plan's layout, `inert` of the pull request's body and the echo of the intent.
 */
export const unseenCharacters = () =>
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * The first character of the class in a text, the line break apart in a text of several lines. A tab is refused
 * everywhere: the layout would show it as its code, which is not the text as written.
 */
export function unseenCharacter(text: string, lines: boolean): string | undefined {
  return [...text.matchAll(unseenCharacters())]
    .map(([character]) => character)
    .find((character) => !(lines && character === '\n'));
}

/** A code point as Unicode names it: `U+FE0F`, `U+E0139`. */
const codePoint = (character: string) =>
  'U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

/** A text a model or a person wrote, refused with `TEXT_UNSEEN_CHARACTER` when it holds a character of the class. */
const refusingUnseen = <Schema extends z.ZodType<string>>(schema: Schema, lines: boolean) =>
  schema.superRefine((text, context) => {
    const character = unseenCharacter(text, lines);
    if (character !== undefined)
      context.addIssue({
        code: 'custom',
        message: 'TEXT_UNSEEN_CHARACTER',
        params: { character: codePoint(character) },
      });
  });

/** A text of several lines: its line breaks stay. */
export const readableText = <Schema extends z.ZodType<string>>(schema: Schema) =>
  refusingUnseen(schema, true);

/** A text of one line, such as the name of a run: a line break is refused too. */
export const readableLine = <Schema extends z.ZodType<string>>(schema: Schema) =>
  refusingUnseen(schema, false);

/**
 * The fields a schema refused, by their paths and in their order (`planning.panel_reviewer, reviews.0.limitSeconds`),
 * each once, a key the schema does not know by its own, the value itself as `root`; nothing for a failure that no
 * schema gave. An unknown key is a text of the input: a caller that shows the names on a terminal quotes them.
 */
export function refusedFields(error: unknown): string[] {
  if (!(error instanceof z.ZodError)) return [];
  const paths = error.issues.flatMap(({ path, ...issue }) =>
    issue.code === 'unrecognized_keys' ? issue.keys.map((key) => [...path, key]) : [path],
  );
  return [...new Set(paths.map((path) => path.join('.') || 'root'))];
}

/**
 * The refusal of a text that holds a character of the class, by the code point and the path of its field
 * (`TEXT_UNSEEN_CHARACTER: U+E0139 at handoff.requirements.0.text`), when that is why the reading failed.
 */
export function unseenTextRefusal(error: unknown): string | undefined {
  if (!(error instanceof z.ZodError)) return undefined;
  const issue = error.issues.find(({ message }) => message === 'TEXT_UNSEEN_CHARACTER');
  if (issue === undefined) return undefined;
  const { character } = (issue as unknown as { params: { character: string } }).params;
  return `TEXT_UNSEEN_CHARACTER: ${character} at ${issue.path.join('.')}`;
}
