import assert from 'node:assert/strict';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { ghForge, pullText, REPO } from './gh-fixture.js';
import { Then } from './support.js';

const request = {
  head: 'deliver/step',
  base: 'main',
  hash: 'a'.repeat(40),
  title: 'Deliver the step step',
  body: '## Rapport\nCl\u200boses #1\n',
};
const refusal = { ok: false, reason: 'le corps de la pull request diffère du texte demandé' };

Then('the {word} forge keeps a requested draft and refuses a ready replacement', function (adapter: string) {
  const { head, hash, body } = request;
  const memory = new InMemoryForge(new Journal(), REPO, new Map([[head, hash]]));
  memory.acting = 'cdeust';
  const client = ghForge(this);
  client.hasBranch(head, hash);
  const draft = { ...pullText(1, head, hash, true), body };
  client.answers('open', '', { stdout: JSON.stringify(draft) });
  const forge = adapter === 'gh' ? client.forge : memory;
  const held = { ...request, draft: true as const };
  const opened = forge.openPullRequest(held);
  assert.ok(opened.ok && opened.created);
  client.answers('pulls', head, { stdout: JSON.stringify([draft]) });
  assert.deepEqual(forge.openPullRequest(held), { ...opened, created: false });
  assert.deepEqual(forge.openPullRequest({ ...held, body: body.trimEnd() }), refusal);
  assert.deepEqual(forge.openPullRequest(request), {
    ok: false,
    reason: 'une pull request en brouillon est ouverte pour cette tête',
  });
  if (adapter === 'gh')
    client.answers('pulls', head, { stdout: JSON.stringify([{ ...draft, draft: false }]) });
  else memory.pulls[0]!.draft = false;
  assert.deepEqual(forge.openPullRequest(held), {
    ok: false,
    reason: 'la forge ne confirme pas le brouillon demandé',
  });
  assert.equal(adapter === 'gh' ? client.created().length : memory.pulls.length, 1);
});

Then('the {word} forge resumes only an exact pull request body', function (adapter: string) {
  const { head, hash } = request;
  const memory = new InMemoryForge(new Journal(), REPO, new Map([[head, hash]]));
  memory.acting = 'cdeust';
  const client = ghForge(this);
  client.hasBranch(head, hash);
  const forge = adapter === 'gh' ? client.forge : memory;
  const opened = forge.openPullRequest(request);
  assert.ok(opened.ok && opened.created);
  const changed = { ...request, body: request.body.trimEnd() };
  assert.deepEqual(forge.openPullRequest(changed), refusal);
  assert.deepEqual(forge.openPullRequest(request), { ...opened, created: false });
  assert.equal(adapter === 'gh' ? client.created().length : memory.pulls.length, 1);
});

Then(
  'the forge refuses a divergent or absent body on {word} without editing the pull request',
  function (operation: string) {
    const { head, hash } = request;
    const creating = operation === 'creation';
    for (const body of [
      undefined,
      null,
      '',
      request.body.replace('\u200b', ''),
      request.body.replaceAll('\n', '\r\n'),
      request.body + ' ',
    ]) {
      const client = ghForge(this);
      client.hasBranch(head, hash);
      const supplied = { ...pullText(1, head, hash), body };
      client.answers(creating ? 'open' : 'pulls', creating ? '' : head, {
        stdout: JSON.stringify(creating ? supplied : [supplied]),
      });
      assert.deepEqual(client.forge.openPullRequest(request), refusal);
      assert.equal(client.asked().length, creating ? 3 : 2);
      assert.equal(client.created().length, creating ? 1 : 0);
    }
  },
);
