// Preloaded in the actual command, with the network replaced before its first import.
globalThis.fetch = async (_url, init) => {
  const trial = process.env.TRIAL;
  if (init.method === 'GET') {
    const checks = trial === 'prior attempt' ? [{ id: 1 }] : [];
    return Response.json({ total_count: checks.length, check_runs: checks });
  }
  if (trial === 'refused create') return new Response('private upstream response', { status: 403 });
  if (trial === 'lost response') throw Error('private upstream response');
  return Response.json({ ...JSON.parse(init.body), id: 7 }, { status: 201 });
};
