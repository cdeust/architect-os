// A stand-in for GitHub, preloaded by the scenarios that start the programs as the workflow does (NODE_OPTIONS
// `--import`): it replaces Node's fetch, answers `METHOD path` from the JSON file FORGE_ANSWERS names, and appends the
// token, the method, the path and the body of each call to the file FORGE_CALLS names. Once the merge of a pull request was
// asked for, its answer named `(merged) METHOD path` comes first. The attestations of a subject are an empty list: the stand-in for gh
// says what is verified. Any other call without an answer is a 404.
import { appendFileSync, readFileSync } from 'node:fs';

globalThis.fetch = (url, init) => {
  const path = String(url).replace('https://api.github.com', '');
  const answers = JSON.parse(readFileSync(process.env.FORGE_ANSWERS, 'utf8'));
  const token = init.headers.Authorization.replace('Bearer ', '');
  const call = [token, init.method, path, ...(init.body === undefined ? [] : [init.body])];
  appendFileSync(process.env.FORGE_CALLS, `${call.join(' ')}\n`);
  const key = `${init.method} ${path}`;
  const merged = readFileSync(process.env.FORGE_CALLS, 'utf8').includes(` PUT ${path}/merge `);
  const attested = path.includes('/attestations/sha256:') ? { attestations: [] } : undefined;
  const answer = (merged ? answers[`(merged) ${key}`] : undefined) ?? answers[key] ?? attested;
  return Promise.resolve(
    new Response(JSON.stringify(answer ?? { message: 'Not Found' }), {
      status: answer === undefined ? 404 : 200,
    }),
  );
};
