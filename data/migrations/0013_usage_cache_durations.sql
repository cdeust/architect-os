-- The two parts of cache_creation_input_tokens, by how long the cache holds what was written (the Messages API gives them
-- in usage.cache_creation): a write for an hour has another price than one for five minutes. A record made before holds
-- neither: its write is priced as a range.
ALTER TABLE usage_records
  ADD COLUMN ephemeral_5m_input_tokens integer CHECK (ephemeral_5m_input_tokens >= 0),
  ADD COLUMN ephemeral_1h_input_tokens integer CHECK (ephemeral_1h_input_tokens >= 0);
