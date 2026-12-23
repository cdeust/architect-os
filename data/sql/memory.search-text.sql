-- memory.search without an embedding: case-insensitive substring match, LIKE wildcards escaped, newest first, after the
-- place $3 when there is one. One row more than the page of $2 is read: it says whether another page follows.
SELECT id, content, tags, 1.0::float8 AS score,
       json_build_object('at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'id', id) AS place
FROM memory.memories
WHERE content ILIKE '%' || replace(replace(replace($1, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  AND ($3::json IS NULL OR (created_at, id) < (($3::json ->> 'at')::timestamptz, ($3::json ->> 'id')::uuid))
ORDER BY created_at DESC, id DESC
LIMIT $2::integer + 1
