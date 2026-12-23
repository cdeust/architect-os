import { z } from 'zod';

// Spec, packages/orchestration/src/impact-evidence.ts. JSON key order is part of the receipt.
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const display = z
  .string()
  .min(1)
  .max(384)
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
const isRelative = (value: string): boolean =>
  !value.includes('\\') &&
  !/^[A-Za-z]:/.test(value) &&
  value.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
const relative = display.refine(isRelative);
const count = z.number().int().nonnegative();
const distinct = (values?: readonly string[]): boolean => new Set(values).size === (values?.length ?? 0);

/** The largest packet Spec takes, in bytes of its JSON. */
export const GROUNDING_BYTES = 8 * 1024;

/**
 * Why a reference the request cites is no listed declaration, no listed path. Spec tells each reader what a reason says.
 * source: Codebase, src/prd_input/matching.rs, enum Reason (its ADR-0060).
 */
const REASONS = [
  'no_path',
  'not_a_name',
  'no_declaration',
  'several_declarations',
  'several_files',
  'over_limit',
  'too_many_references',
] as const;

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
    // The three lists below are absent when Codebase is older than its ADR-0060. A directory may end with a slash.
    matched_paths: z.array(display.refine((value) => isRelative(value.replace(/\/$/, '')))).optional(),
    unresolved_references: z
      .array(z.strictObject({ reference: display, reason: z.enum(REASONS) }))
      .optional(),
    /** How many answers the host left out for the packet to hold in its bytes. */
    omitted_references: count.positive().optional(),
  })
  .refine(
    (value) =>
      value.commit.length === value.tree.length &&
      distinct(value.matched_symbols.map((symbol) => symbol.qualified_name)) &&
      distinct(value.matched_paths) &&
      distinct(value.unresolved_references?.map(({ reference }) => reference)) &&
      Buffer.byteLength(JSON.stringify(value)) <= GROUNDING_BYTES,
  );

export type DefineGrounding = z.infer<typeof defineGrounding>;
