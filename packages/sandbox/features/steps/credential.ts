import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostCredential } from '../../src/host-credential.js';
import { requestSecrets } from '../../src/upstream-reason.js';
import { commandCredential, usageOf, type Credential, type CredentialSource } from '../../src/auth-proxy.js';
import {
  Given,
  Then,
  When,
  assertMatches,
  messageMatches,
  stored,
  withComposedCredentials,
  type SandboxWorld,
} from './helpers.js';

When('I read the usage of an {string} body {string}', function (contentType: string, body: string) {
  this.state['usage'] = usageOf(contentType, body, requestSecrets([]));
});

When(
  'I read the usage, the credential {string} sent, of an {string} body {string}',
  function (credential: string, contentType: string, body: string) {
    this.state['usage'] = usageOf(contentType, withComposedCredentials(body), requestSecrets([credential]));
  },
);

When('I read the usage of a server-sent-events body:', function (body: string) {
  this.state['usage'] = usageOf('text/event-stream', body, requestSecrets([]));
});

When(
  'I read the usage, the credential {string} sent, of a server-sent-events body:',
  function (credential: string, body: string) {
    this.state['usage'] = usageOf('text/event-stream', body, requestSecrets([credential]));
  },
);

Then('the usage is {string}', function (json: string) {
  assert.deepEqual(stored(this, 'usage'), JSON.parse(json));
});

/** The scenario's temporary folder, created on first use and removed by the After hook. */
function credentialDir(world: SandboxWorld): string {
  let dir = world.state['credentialDir'] as string | undefined;
  if (dir === undefined) {
    const made = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cred-')));
    world.cleanups.push(() => rmSync(made, { recursive: true, force: true }));
    world.state['credentialDir'] = dir = made;
  }
  return dir;
}

/** Writes `body` as an executable node script in the scenario's folder and returns the argv that runs it. */
function script(world: SandboxWorld, body: string): string[] {
  const file = join(credentialDir(world), 'cred.mjs');
  writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(file, 0o755);
  return [process.execPath, file];
}

Given(
  'a credential command that counts its runs and prints the access token {string} valid for one hour',
  function (token: string) {
    const counter = (this.state['counter'] = join(credentialDir(this), 'count'));
    const argv = script(
      this,
      `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(counter)}, 'x');` +
        `console.log(JSON.stringify({ claudeAiOauth: { accessToken: ${JSON.stringify(token)}, expiresAt: Date.now() + 3600e3 } }));`,
    );
    this.state['argv'] = argv;
    this.state['source'] = commandCredential(argv);
  },
);

Given(
  'a credential command that prints the access token {string} expired since the epoch plus {int} ms',
  function (token: string, expiresAt: number) {
    const argv = script(
      this,
      `console.log(JSON.stringify({ claudeAiOauth: { accessToken: ${JSON.stringify(token)}, expiresAt: ${expiresAt} } }));`,
    );
    this.state['source'] = commandCredential(argv);
  },
);

Given('a credential command that prints {string}', function (text: string) {
  this.state['source'] = commandCredential(script(this, `console.log(${JSON.stringify(text)});`));
});

Given(
  'a credential command that prints {string} and exits with code {int}',
  function (text: string, code: number) {
    this.state['source'] = commandCredential(
      script(this, `console.log(${JSON.stringify(text)}); process.exit(${code});`),
    );
  },
);

Given(
  'a credential command that prints {string} then kills itself with {string}',
  function (text: string, signal: string) {
    this.state['source'] = commandCredential(
      script(
        this,
        `console.log(${JSON.stringify(text)}); process.kill(process.pid, ${JSON.stringify(signal)});`,
      ),
    );
  },
);

Given('a credential command that does not exist', function () {
  this.state['source'] = commandCredential([join(credentialDir(this), 'absent')]);
});

Given(
  'a credential command whose argument holds a NUL byte, which execFile refuses by throwing',
  function () {
    this.state['source'] = commandCredential(['/usr/bin/true', 'fake\0argument']);
  },
);

When('I read the credential twice', async function () {
  const source = stored<CredentialSource>(this, 'source');
  this.state['readings'] = [await source(), await source()];
});

Then('both readings give the access token {string}', function (token: string) {
  const readings = stored<Credential[]>(this, 'readings');
  assert.equal(readings.length, 2);
  for (const reading of readings) assertMatches(reading, { accessToken: token });
});

Then('the credential command ran {int} time(s)', function (times: number) {
  assert.equal(readFileSync(stored<string>(this, 'counter'), 'utf8'), 'x'.repeat(times));
});

Then('reading the credential is refused with {string}', async function (pattern: string) {
  await assert.rejects(stored<CredentialSource>(this, 'source')(), messageMatches(pattern));
});

Given('a credential command that prints the JSON {string}', function (json: string) {
  const argv = script(this, `console.log(${JSON.stringify(json)});`);
  this.state['argv'] = argv;
  this.state['source'] = commandCredential(argv);
});

Then('reading the credential gives {string}', async function (json: string) {
  assert.deepEqual(await stored<CredentialSource>(this, 'source')(), JSON.parse(json));
});

Given('a credential command with no argv', function () {
  this.state['argv'] = [];
  this.state['source'] = commandCredential([]);
});

Given('a credential command that prints a valid credential padded to {int} bytes', function (size: number) {
  const json = JSON.stringify({ claudeAiOauth: { accessToken: 'a' } });
  // The spaces stand before the last brace: an output cut short is no JSON any more.
  const program = `process.stdout.write(${JSON.stringify(json.slice(0, -1))} + ' '.repeat(${size - json.length}) + '}');`;
  this.state['source'] = commandCredential(script(this, program));
});

Given(
  'a credential command that prints the access token {string} expiring at {int} ms, read with the clock at {int} ms',
  function (token: string, expiresAt: number, now: number) {
    const argv = script(
      this,
      `console.log(JSON.stringify({ claudeAiOauth: { accessToken: ${JSON.stringify(token)}, expiresAt: ${expiresAt} } }));`,
    );
    this.state['source'] = commandCredential(argv, 60_000, () => now);
  },
);

Then('reading the credential is refused', async function () {
  await assert.rejects(stored<CredentialSource>(this, 'source')(), messageMatches('expired'));
});

Then('reading the credential is accepted', async function () {
  await assert.doesNotReject(stored<CredentialSource>(this, 'source')());
});

Given(
  'a credential command that counts its runs and prints the access token {string} at its first run and {string} afterwards',
  function (first: string, later: string) {
    const counter = (this.state['counter'] = join(credentialDir(this), 'count'));
    const argv = script(
      this,
      `import { appendFileSync, readFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(counter)}, 'x');` +
        `const token = readFileSync(${JSON.stringify(counter)}, 'utf8') === 'x' ? ${JSON.stringify(first)} : ${JSON.stringify(later)};` +
        `console.log(JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt: Date.now() + 3600e3 } }));`,
    );
    this.state['source'] = commandCredential(argv);
  },
);

When(
  'I read the credential, then again saying each of {string} was just refused',
  async function (refusals: string) {
    const source = stored<CredentialSource>(this, 'source');
    const readings = [await source()];
    for (const refused of JSON.parse(refusals) as string[]) readings.push(await source(refused));
    this.state['readings'] = readings;
  },
);

Then('the readings give the access tokens {string}', function (tokens: string) {
  assert.deepEqual(
    stored<Credential[]>(this, 'readings').map((reading) => reading.accessToken),
    JSON.parse(tokens),
  );
});

When('I select the host credential with env {string}', function (json: string) {
  const selected = hostCredential(
    JSON.parse(json) as Record<string, string | undefined>,
    stored<string[]>(this, 'argv'),
  );
  this.state['scheme'] = selected.scheme;
  this.state['source'] = selected.source;
});

Then('the selected host credential scheme is {string}', function (scheme: string) {
  assert.equal(stored<string>(this, 'scheme'), scheme);
});

Then(
  'selecting the host credential with env {string} is refused with {string}',
  function (json: string, pattern: string) {
    assert.throws(
      () =>
        hostCredential(
          JSON.parse(json) as Record<string, string | undefined>,
          stored<string[]>(this, 'argv'),
        ),
      messageMatches(pattern),
    );
  },
);
