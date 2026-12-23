-- memory.search with an embedding: cosine similarity, nearest first, after the place $3 when there is one. The search is
-- exact: an approximate index gives at most its candidate list and may leave a near memory out, so that no page could
-- say that nothing else precedes it (migrations/0012_paged_reads.sql). One row more than the page of $2 is read.
SELECT id, content, tags, (1 - (embedding <=> $1::vector))::float8 AS score,
       json_build_object('distance', embedding <=> $1::vector, 'id', id) AS place
FROM memory.memories
WHERE embedding IS NOT NULL
  AND ($3::json IS NULL
       OR (embedding <=> $1::vector, id) > (($3::json ->> 'distance')::float8, ($3::json ->> 'id')::uuid))
ORDER BY embedding <=> $1::vector, id
LIMIT $2::integer + 1
