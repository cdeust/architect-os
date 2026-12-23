-- steps.readArtifact: one artifact of a Step with its bytes in base64. No row: the Step holds no such artifact.
SELECT run, step, kind, NULLIF(name, '') AS name, sha256, recorded_at,
       translate(encode(content, 'base64'), E'\n', '') AS bytes
FROM step_artifacts
WHERE run = $1 AND step = $2 AND kind = $3 AND name = COALESCE($4, '')
