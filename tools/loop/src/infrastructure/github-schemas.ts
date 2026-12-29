// The fields of the REST API of GitHub the forge reads (docs/design/journal/336.md), each answer checked before it is
// believed. Built inside functions: a schema at module level is evaluated once, when the file loads, and the mutation
// run would replay the whole suite for each of its mutants.
// source: https://docs.github.com/en/rest/commits/commits#get-a-commit
// source: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
// source: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
// source: https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request
// source: https://docs.github.com/en/rest/git/trees#get-a-tree
// source: https://docs.github.com/en/rest/commits/commits#compare-two-commits
// source: https://docs.github.com/en/rest/repos/repos#list-repository-activities
import { z } from 'zod';

const sha = () => z.string().regex(/^[0-9a-f]{40}$/);
const repository = () => z.object({ full_name: z.string() });

export const refSchema = () => z.object({ object: z.object({ sha: sha() }) });

export const compareSchema = () => z.object({ status: z.string() });

/** The commit two others both descend from, as their comparison names it. */
export const mergeBaseSchema = () => z.object({ merge_base_commit: z.object({ sha: sha() }) });

/** A changed file: its name, and its former name when it was renamed. */
export const fileSchema = () => z.object({ filename: z.string(), previous_filename: z.string().optional() });

export const commitSchema = () =>
  z.object({
    sha: sha(),
    parents: z.array(z.object({ sha: sha() })),
    files: z.array(fileSchema()),
  });

export const treeSchema = () =>
  z.object({
    truncated: z.boolean(),
    tree: z.array(
      z.object({
        path: z.string(),
        type: z.string(),
        mode: z.string(),
        sha: sha(),
        size: z.number().int().nonnegative().optional(),
      }),
    ),
  });

// https://docs.github.com/en/rest/git/blobs#get-a-blob
export const blobSchema = () =>
  z.object({
    sha: sha(),
    encoding: z.literal('base64'),
    content: z.string(),
    size: z.number().int().nonnegative(),
  });

/** A pull request as the list of a branch gives it: merged when it has a time of merge. */
export const pullsSchema = () =>
  z.array(
    z.object({
      number: z.number().int().positive(),
      state: z.string(),
      merged_at: z.string().nullable(),
      merge_commit_sha: sha().nullable(),
      head: z.object({ ref: z.string(), sha: sha(), repo: repository().nullable() }),
    }),
  );

/** Who merged a pull request: the list does not say, the pull request itself does. */
export const mergedSchema = () =>
  z.object({ merged_by: z.object({ id: z.number().int().positive() }).nullable() });

/** The two ends of a pull request: the tip of its base and its own head. */
export const endsSchema = () => z.object({ base: z.object({ sha: sha() }), head: z.object({ sha: sha() }) });

/** A review: a deleted account has no user, and is no operator. */
export const reviewsSchema = () =>
  z.array(
    z.object({
      user: z.object({ id: z.number().int().positive() }).nullable(),
      state: z.string(),
      commit_id: sha().nullable(),
    }),
  );

export const filesSchema = () => z.array(fileSchema());

/** A change of a branch: what it was, the commits before and after it, and who made it (null for a deleted account). */
export const activitySchema = () =>
  z.array(
    z.object({
      timestamp: z.iso.datetime(),
      activity_type: z.string(),
      ref: z.string(),
      before: sha(),
      after: sha(),
      actor: z.object({ id: z.number().int().positive() }).nullable(),
    }),
  );

/** A created check: its identifier alone is read, to know the forge answered. */
export const checkRunSchema = () => z.object({ id: z.number().int().positive() });
