-- memory.search without an embedding: case-insensitive substring match, LIKE wildcards escaped, newest first: the page of
-- $2 memories after the cursor $3 (the first page when $3 is null), and one more, which says that the list goes on.
SELECT id, content, tags, 1.0::float8 AS score, json_build_array(created_at, id)::text AS cursor
FROM memory.memories
WHERE content ILIKE '%' || replace(replace(replace($1, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  AND ($3::text IS NULL OR (created_at, id) < (($3::json->>0)::timestamptz, ($3::json->>1)::uuid))
ORDER BY created_at DESC, id DESC
LIMIT $2::bigint + 1
