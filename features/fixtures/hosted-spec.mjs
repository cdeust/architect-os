import producer from '../../tools/define/producer.json' with { type: 'json' };

const [, , command, trial, work] = process.argv;
process.chdir(work);
globalThis.fetch = async (url, init) => {
  const files = 'https://raw.githubusercontent.com/cdeust/ai-architect-mcp-spec/';
  if (
    url === files + producer.commit + '/mcp-server/index.js' &&
    init.redirect === 'error' &&
    !init.headers
  ) {
    console.log('bundle');
    const { bytes } = producer.files['mcp-server/index.js'];
    if (trial === 'unavailable') return new Response(null, { status: 503 });
    if (trial === 'redirect') return Response.redirect('https://example.invalid');
    return new Response(Buffer.alloc(bytes + (trial === 'oversized' ? 1 : trial === 'truncated' ? -1 : 0)));
  }
  const ref = 'https://api.github.com/repos/cdeust/architect-os/git/ref/heads/' + command + '/demo/';
  if (url === ref + 'a'.repeat(40) && init.headers.authorization === 'Bearer fixture-only') {
    console.log('proposal');
    if (trial === 'altered grounding') {
      process.env.DEFINE_GROUNDING_SHA256 = 'b'.repeat(64);
      process.env.DEFINE_GROUNDING = Buffer.from(
        JSON.stringify({
          commit: 'a'.repeat(40),
          tree: 'b'.repeat(40),
          producer: { version: '0.15.0', binary_sha256: 'c'.repeat(64) },
          graph_stats: { nodes: 1, edges: 0, communities: 0, processes: 0 },
          matched_symbols: [],
        }),
      ).toString('base64');
      return new Response(null, { status: 404 });
    }
    if (trial === 'missing grounding') return new Response(null, { status: 404 });
    if (trial === 'an existing proposal') return Response.json({ object: { sha: 'b'.repeat(40) } });
    return new Response('private upstream content', { status: 503 });
  }
  console.log('unexpected request');
  throw Error('unexpected request');
};
if (command === 'provision') await import('../../scripts/provision-spec.mjs');
else await import('../../scripts/hosted-spec.mjs');
