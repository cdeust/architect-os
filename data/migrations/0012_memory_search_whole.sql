-- 0012: a search by embedding gives every memory it is asked for. An HNSW index gives at most `hnsw.ef_search` rows of a
-- search, 40 by default, without a word on the others (github.com/pgvector/pgvector, "HNSW", "Query Options"). Without
-- the index the order is computed on every memory, and is exact.
DROP INDEX memory.memories_embedding_idx;
