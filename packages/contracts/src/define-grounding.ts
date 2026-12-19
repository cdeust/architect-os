import { z } from 'zod';

// Spec #496, orchestration/impact-evidence.ts. JSON key order is part of the receipt.
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const display = z
  .string()
  .min(1)
  .max(384)
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
const relative = display.refine(
  (value) =>
    !value.includes('\\') &&
    !/^[A-Za-z]:/.test(value) &&
    value.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git'),
);
const count = z.number().int().nonnegative();

export const defineGrounding = z
  .strictObject({
    commit: oid,
    tree: oid,
    producer: z.strictObject({ version: display, binary_sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    graph_stats: z.strictObject({ nodes: count, edges: count, communities: count, processes: count }),
    matched_symbols: z
      .array(
        z.strictObject({
          qualified_name: display,
          file_path: relative,
          match_mode: z.enum(['verbatim', 'exact_name']),
        }),
      )
      .max(32),
  })
  .refine(
    (value) =>
      value.commit.length === value.tree.length &&
      new Set(value.matched_symbols.map((symbol) => symbol.qualified_name)).size ===
        value.matched_symbols.length &&
      Buffer.byteLength(JSON.stringify(value)) <= 8 * 1024,
  );

export type DefineGrounding = z.infer<typeof defineGrounding>;
