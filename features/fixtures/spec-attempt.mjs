// Preloaded in the actual command, with the network replaced before its first import.
if (process.env.GRANT_CASE) await import('./planning-admission.mjs');
globalThis.fetch = async (_url, init) => {
  if (process.env.GRANT_CASE) console.log(init.method);
  const trial = process.env.TRIAL;
  if (init.method === 'GET') {
    const checks = trial === 'prior attempt' ? [{ id: 1 }] : [];
    return Response.json({ total_count: checks.length, check_runs: checks });
  }
  if (trial === 'lost response') throw Error('private upstream response');
  return Response.json({ ...JSON.parse(init.body), id: 7 }, { status: 201 });
};
