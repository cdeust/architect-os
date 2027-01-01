import { z } from 'zod';

// Spec #496, orchestration/impact-evidence.ts. JSON key order is part of the receipt.
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const display = z
  .string()
  .min(1)
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
const isRelative = (value: string) =>
  !value.includes('\\') &&
  !/^[A-Za-z]:/.test(value) &&
  value.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
const relative = display.refine(isRelative);
const distinct = (values: readonly string[]) => new Set(values).size === values.length;
const count = z.number().int().nonnegative();

export const defineGrounding = z
  .strictObject({
    commit: oid,
    tree: oid,
    producer: z.strictObject({ version: display, binary_sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    graph_stats: z.strictObject({ nodes: count, edges: count, communities: count, processes: count }),
    matched_symbols: z.array(
      z.strictObject({
        qualified_name: display,
        file_path: relative,
        match_mode: z.enum(['verbatim', 'exact_name']),
      }),
    ),
    // The files and directories the request cites and the graph holds; Codebase may end a directory with a slash. It is
    // optional and last: a packet written without it keeps its bytes, and so its digest.
    matched_paths: z
      .array(display.refine((value) => isRelative(value.replace(/\/$/, ''))))
      .refine(distinct)
      .optional(),
  })
  .refine(
    (value) =>
      value.commit.length === value.tree.length &&
      distinct(value.matched_symbols.map((symbol) => symbol.qualified_name)),
  );

export type DefineGrounding = z.infer<typeof defineGrounding>;
