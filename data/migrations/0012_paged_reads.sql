-- 0012: the indexes of the reads by pages (docs/design/journal/427.md): each page reads its own rows, whatever the table
-- holds, in the total order that its place names.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- memory.search by text: newest first, then the id; and the memories that hold a rare word, without reading the others.
CREATE INDEX memories_newest_idx ON memory.memories (created_at DESC, id DESC);
CREATE INDEX memories_content_idx ON memory.memories USING gin (content gin_trgm_ops);

-- memory.search by similarity is exact. The approximate index gave at most `hnsw.ef_search` rows, 40 by default, of a
-- page of 50, and could leave out a memory nearer than those it gave: a read by pages could not be complete.
DROP INDEX memory.memories_embedding_idx;

-- usage.aggregate groups and sorts bytewise: the index holds the records in that order.
DROP INDEX usage_records_task_idx;
CREATE INDEX usage_records_page_idx
  ON usage_records (task COLLATE "C", layer COLLATE "C", model COLLATE "C" NULLS FIRST);
