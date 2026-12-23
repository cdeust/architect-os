import { hash } from 'node:crypto';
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
    if (trial.startsWith('a rerun')) {
      const grounding = JSON.stringify({
        commit: 'a'.repeat(40),
        tree: 'b'.repeat(40),
        producer: { version: '0.15.0', binary_sha256: 'c'.repeat(64) },
        graph_stats: { nodes: 1, edges: 0, communities: 0, processes: 0 },
        matched_symbols: [],
      });
      process.env.DEFINE_GROUNDING = Buffer.from(grounding).toString('base64');
      process.env.DEFINE_GROUNDING_SHA256 = hash('sha256', grounding);
      return new Response(null, { status: 404 });
    }
    if (trial === 'missing grounding') return new Response(null, { status: 404 });
    if (trial === 'an existing proposal') return Response.json({ object: { sha: 'b'.repeat(40) } });
    return new Response('private upstream content', { status: 503 });
  }
  if (url === 'https://api.github.com/repos/o/r/actions/runs/900/jobs?filter=all&per_page=100&page=1') {
    console.log('jobs of the run');
    if (trial === 'a rerun GitHub cannot explain') return new Response('private', { status: 503 });
    const name = 'Generate the reviewed package from the accepted merge';
    const steps = [{ name, conclusion: 'failure' }];
    return Response.json({
      jobs: [{ name: 'loop / generate and review ' + command, run_attempt: 1, completed_at: null, steps }],
    });
  }
  console.log('unexpected request');
  throw Error('unexpected request');
};
if (command === 'provision') await import('../../scripts/provision-spec.mjs');
else await import('../../scripts/hosted-spec.mjs');
