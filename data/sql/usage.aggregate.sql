-- usage.aggregate: M2, the sums per task, layer and model, of one task ($1) or of all ($1 null), after the place $3 when
-- there is one. One group more than the page of $2 is read: it says whether another page follows. A token count absent
-- from a record counts 0. The order is bytewise (COLLATE "C"), as the in-memory store sorts, and that of the index
-- usage_records_page_idx: a page reads the records of its own groups. The sums are cast to float8: pg gives a bigint as
-- a string, and a float8 is exact up to 2^53 tokens.
SELECT task COLLATE "C" AS task, layer COLLATE "C" AS layer, model COLLATE "C" AS model,
       count(*)::float8                                      AS requests,
       COALESCE(sum(input_tokens), 0)::float8                AS input_tokens,
       COALESCE(sum(output_tokens), 0)::float8               AS output_tokens,
       COALESCE(sum(cache_read_input_tokens), 0)::float8     AS cache_read_input_tokens,
       COALESCE(sum(cache_creation_input_tokens), 0)::float8 AS cache_creation_input_tokens,
       COALESCE(sum(ephemeral_5m_input_tokens), 0)::float8   AS ephemeral_5m_input_tokens,
       COALESCE(sum(ephemeral_1h_input_tokens), 0)::float8   AS ephemeral_1h_input_tokens,
       json_build_object('task', task COLLATE "C", 'layer', layer COLLATE "C", 'model', model COLLATE "C") AS place
FROM usage_records
WHERE ($1::text IS NULL OR task COLLATE "C" = $1::text)
  AND ($3::json IS NULL
       OR (task COLLATE "C" >= $3::json ->> 'task'
           AND ((task COLLATE "C", layer COLLATE "C") > ($3::json ->> 'task', $3::json ->> 'layer')
                OR (task COLLATE "C" = $3::json ->> 'task' AND layer COLLATE "C" = $3::json ->> 'layer'
                    AND model IS NOT NULL
                    AND ($3::json ->> 'model' IS NULL OR model COLLATE "C" > $3::json ->> 'model')))))
GROUP BY task COLLATE "C", layer COLLATE "C", model COLLATE "C"
ORDER BY task COLLATE "C", layer COLLATE "C", model COLLATE "C" NULLS FIRST
LIMIT $2::integer + 1
