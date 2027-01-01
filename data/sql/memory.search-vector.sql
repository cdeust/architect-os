-- memory.search with an embedding: cosine similarity, the closest first: the page of $2 memories after the cursor $3 (the
-- first page when $3 is null), and one more, which says that the list goes on.
SELECT id, content, tags, (1 - (embedding <=> $1::vector))::float8 AS score,
       json_build_array((embedding <=> $1::vector)::text, id)::text AS cursor
FROM memory.memories
WHERE embedding IS NOT NULL
  AND ($3::text IS NULL OR (embedding <=> $1::vector, id) > (($3::json->>0)::float8, ($3::json->>1)::uuid))
ORDER BY embedding <=> $1::vector, id
LIMIT $2::bigint + 1
