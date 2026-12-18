import { z } from 'zod';

/**
 * What a person cannot read as written (journal, §282): a control, a format character (bidirectional, zero width), a
 * lone surrogate, a private use or unassigned code point (as the Unicode of the running Node knows it), a line or
 * paragraph separator, a default-ignorable code point (fillers such as U+3164 and U+034F, variation selectors U+FE00 to
 * U+FE0F and U+E0100 to U+E01EF, the emoji presentation selector U+FE0F included) and the blank Braille pattern U+2800.
 * The one class of the repository: a text a model or a person wrote that holds one is refused where it is read, and the
 * renderer shows any that reaches it as its code.
 */
export const unseenCharacters = () =>
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** The first character of the class in a text, a line break and a tab apart, which a reader sees. */
export function unseenCharacter(text: string): string | undefined {
  return [...text.matchAll(unseenCharacters())]
    .map(([character]) => character)
    .find((c) => c !== '\n' && c !== '\t');
}

/** A code point as Unicode names it: `U+FE0F`, `U+E0139`. */
const codePoint = (character: string) =>
  'U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

/** A text a model or a person wrote, refused with `TEXT_UNSEEN_CHARACTER` when it holds a character of the class. */
export const readableText = <Schema extends z.ZodType<string>>(schema: Schema) =>
  schema.superRefine((text, context) => {
    const character = unseenCharacter(text);
    if (character !== undefined)
      context.addIssue({
        code: 'custom',
        message: 'TEXT_UNSEEN_CHARACTER',
        params: { character: codePoint(character) },
      });
  });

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
