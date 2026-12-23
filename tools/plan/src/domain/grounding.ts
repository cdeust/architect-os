import { defineGrounding, GROUNDING_BYTES, type DefineGrounding } from '@architect-os/contracts';

const { matched_paths: paths, unresolved_references: unresolved } = defineGrounding.shape;
const path = paths.unwrap().element;
const reference = unresolved.unwrap().element;
type Path = NonNullable<DefineGrounding['matched_paths']>[number];
type Unresolved = NonNullable<DefineGrounding['unresolved_references']>[number];

/** What Codebase answers to each reference a text cites, in its order: a path that exists, or why there is none. */
export interface CitedReferences {
  readonly paths: readonly string[];
  readonly unresolved: readonly { readonly reference: string; readonly reason: string }[];
}

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/**
 * The observations of a graph with what it answers to the references of the request, in the bytes the receipt may hold:
 * the declarations first, whole, then the paths, then the reasons. An answer that does not fit, or that no receipt may
 * show (a control character, a name past the bound), is counted in `omitted_references`: a cut list says so, and a long
 * request does not stop Define.
 */
export function withCited(
  declared: Omit<DefineGrounding, 'matched_paths' | 'unresolved_references' | 'omitted_references'>,
  cited: CitedReferences,
): DefineGrounding {
  const total = cited.paths.length + cited.unresolved.length;
  // One comma for each answer: at most two bytes more than the packet needs.
  let room =
    GROUNDING_BYTES -
    bytes({ ...declared, matched_paths: [], unresolved_references: [], omitted_references: total });
  const fits = (answer: unknown): boolean => {
    const cost = bytes(answer) + 1;
    if (cost > room) return false;
    room -= cost;
    return true;
  };
  const matched_paths = cited.paths.filter(
    (held): held is Path => path.safeParse(held).success && fits(held),
  );
  const unresolved_references = cited.unresolved.filter(
    (held): held is Unresolved => reference.safeParse(held).success && fits(held),
  );
  const omitted = total - matched_paths.length - unresolved_references.length;
  return {
    ...declared,
    matched_paths,
    unresolved_references,
    ...(omitted > 0 && { omitted_references: omitted }),
  };
}
