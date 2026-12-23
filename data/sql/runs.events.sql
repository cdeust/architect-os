-- runs.events: the events of a run in order, after the place $3 when there is one. One event more than the page of $2 is
-- read: it says whether another page follows. No row: unknown run. One row without a place: no event there.
SELECT e.run_id, e.seq, e.type, e.payload, e.at, e.seq AS place
FROM runs r LEFT JOIN run_events e ON e.run_id = r.id AND ($3::integer IS NULL OR e.seq > $3::integer)
WHERE r.id = $1::uuid
ORDER BY e.seq
LIMIT $2::integer + 1
