// GitHub, for the commands of specimens.yml (docs/design/journal/433.md): the history of main holds every commit but
// ffff…, which is ahead of it. The question is asked of the commit of the run, with the token of the job.
import assert from 'node:assert/strict';

const { GITHUB_SHA } = process.env;
globalThis.fetch = async (url, init) => {
  const [, base, head] =
    /^https:\/\/api\.github\.com\/repos\/cdeust\/architect-os\/compare\/([0-9a-f]{40})\.\.\.(.+)$/.exec(
      String(url),
    ) ?? [];
  assert.equal(head, GITHUB_SHA);
  assert.equal(init?.headers?.authorization, 'Bearer fixture');
  return Response.json({ status: base === 'f'.repeat(40) ? 'diverged' : 'ahead' });
};
