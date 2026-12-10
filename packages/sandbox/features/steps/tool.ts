import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthProxyOptions, CredentialSource } from '../../src/auth-proxy.js';
import { ZodError } from 'zod';
import { authProxyOptions, loadTool, parseTool, type Tool } from '../../src/tool.js';
import { PKG, Then, When, stored } from './helpers.js';

const committed = (file = 'code.json'): Record<string, any> =>
  JSON.parse(readFileSync(join(PKG, file), 'utf8')) as Record<string, any>;

// Named defects of the committed file, one per row of the "rejects a broken copy" Examples.
const DEFECTS: Record<string, (t: Record<string, any>) => unknown> = {
  'a misspelt key': (t) => (t['plugins'] = []),
  'a usage log in the old host home': (t) => (t['authProxy']['usageLog'] = '${home}/usage.jsonl'),
  'a usage log above persistent state': (t) => (t['authProxy']['usageLog'] = '${state}/../usage.jsonl'),
  'an empty command': (t) => (t['command'] = []),
  'a plain-http upstream': (t) => (t['authProxy']['upstream'] = 'http://api.anthropic.com'),
  'an xhttps upstream': (t) => (t['authProxy']['upstream'] = 'xhttps://api.anthropic.com'),
  'an httpsx upstream': (t) => (t['authProxy']['upstream'] = 'httpsx://api.anthropic.com'),
  'an unanchored route': (t) => (t['authProxy']['routes'] = ['/v1/messages']),
  'no body field': (t) => (t['authProxy']['policy']['bodyFields'] = []),
  'a zero body size limit': (t) => (t['authProxy']['policy']['maxBodyBytes'] = 0),
  'a fractional body size': (t) => (t['authProxy']['policy']['maxBodyBytes'] = 1.5),
  'an absolute launcher prompt file': (t) => (t['launcherPromptFile'] = '/etc/review.md'),
  'a launcher prompt file outside the package': (t) => (t['launcherPromptFile'] = 'prompts/../../review.md'),
  'an empty launcher prompt file': (t) => (t['launcherPromptFile'] = ''),
  'no launcher prompt file': (t) => delete t['launcherPromptFile'],
  'a relative credential program': (t) => (t['authProxy']['credentialCommand'][0] = 'security'),
  'a credential program with a trailing slash': (t) =>
    (t['authProxy']['credentialCommand'][0] = '/usr/bin/security/'),
  'a credential program with ..': (t) =>
    (t['authProxy']['credentialCommand'][0] = '/usr/bin/../bin/security'),
  'an empty credential command': (t) => (t['authProxy']['credentialCommand'] = []),
  'an empty credential argument': (t) => (t['authProxy']['credentialCommand'][1] = ''),
  'a command that reads the project settings': (t) =>
    (t['command'] = (t['command'] as string[]).map((word) => (word === 'user' ? 'project' : word))),
  'a command that names user after another option': (t) =>
    (t['command'] = (t['command'] as string[]).map((word) =>
      word === '--setting-sources' ? '--add-dir' : word,
    )),
  'a command that reads every setting source': (t) =>
    (t['command'] = (t['command'] as string[]).filter(
      (word) => word !== '--setting-sources' && word !== 'user',
    )),
  'a command without --disable-slash-commands': (t) =>
    (t['command'] = (t['command'] as string[]).filter((word) => word !== '--disable-slash-commands')),
};

const credentialSource: CredentialSource = async () => ({ accessToken: 'unused' });

When('I build the auth proxy options with the session token {string}', function (sessionToken: string) {
  this.state['options'] = authProxyOptions(
    stored<Tool>(this, 'tool'),
    sessionToken,
    credentialSource,
    '/fixture',
  );
});

When(
  'I build the auth proxy options with the session token {string} and the scheme {string}',
  function (sessionToken: string, scheme: string) {
    this.state['options'] = authProxyOptions(
      stored<Tool>(this, 'tool'),
      sessionToken,
      credentialSource,
      '/fixture',
      scheme as 'bearer' | 'x-api-key',
    );
  },
);

Then('the auth proxy options carry the scheme {string}', function (scheme: string) {
  assert.equal(stored<AuthProxyOptions>(this, 'options').scheme, scheme);
});

Then('the auth proxy options carry the upstream, routes, betas and policy of code.json', function () {
  const { upstream, routes, betas, policy } = stored<AuthProxyOptions>(this, 'options');
  const { authProxy } = committed();
  assert.deepEqual(
    { upstream, routes, betas, policy },
    {
      upstream: authProxy['upstream'],
      routes: authProxy['routes'],
      betas: authProxy['betas'],
      policy: authProxy['policy'],
    },
  );
});

Then(
  'the auth proxy options carry the session token {string} and the given credential source',
  function (token: string) {
    const options = stored<AuthProxyOptions>(this, 'options');
    assert.equal(options.sessionToken, token);
    assert.equal(options.credential, credentialSource);
  },
);

Then('the auth proxy usage log is {string} under the runtime root', function (path: string) {
  assert.equal(stored<AuthProxyOptions>(this, 'options').usageLog?.path, join('/fixture', path));
});

When('I load the committed review.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'review.json'));
});

Then('the tool launcher prompt file is {string}', function (file: string) {
  assert.equal(stored<Tool>(this, 'tool').launcherPromptFile, file);
});

When('I load the committed scout.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'scout.json'));
});

When('I break a copy of the committed scout.json with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed('scout.json');
  breakIt(broken);
  this.state['broken'] = broken;
});

When('I load the committed reflect.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'reflect.json'));
});

When('I break a copy of the committed reflect.json with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed('reflect.json');
  breakIt(broken);
  this.state['broken'] = broken;
});

When('I load the committed spec.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'spec.json'));
});

When('I break a copy of the committed spec.json with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed('spec.json');
  breakIt(broken);
  this.state['broken'] = broken;
});

Then(
  'the spec.json auth proxy and command are those of review.json, with --disable-slash-commands',
  function () {
    const { description: _a, launcherPromptFile: _b, ...own } = committed('spec.json');
    const { description: _c, launcherPromptFile: _d, ...review } = committed('review.json');
    const words = review['command'] as string[];
    assert.deepEqual(own, {
      ...review,
      command: [...words.slice(0, -2), '--disable-slash-commands', ...words.slice(-2)],
    });
  },
);

Then(
  'the reflect.json auth proxy and command are those of review.json, with --disable-slash-commands',
  function () {
    const { description: _a, launcherPromptFile: _b, ...own } = committed('reflect.json');
    const { description: _c, launcherPromptFile: _d, ...review } = committed('review.json');
    const words = review['command'] as string[];
    assert.deepEqual(own, {
      ...review,
      command: [...words.slice(0, -2), '--disable-slash-commands', ...words.slice(-2)],
    });
  },
);

Then(
  'the scout.json auth proxy and command are those of review.json, with --disable-slash-commands',
  function () {
    const { description: _a, launcherPromptFile: _b, ...own } = committed('scout.json');
    const { description: _c, launcherPromptFile: _d, ...review } = committed('review.json');
    const words = review['command'] as string[];
    assert.deepEqual(own, {
      ...review,
      command: [...words.slice(0, -2), '--disable-slash-commands', ...words.slice(-2)],
    });
  },
);

When('I load the committed fresh.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'fresh.json'));
});

When('I break a copy of the committed fresh.json with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed('fresh.json');
  breakIt(broken);
  this.state['broken'] = broken;
});

Then(
  'the fresh.json auth proxy and command are those of review.json, with --disable-slash-commands',
  function () {
    const { description: _a, launcherPromptFile: _b, ...own } = committed('fresh.json');
    const { description: _c, launcherPromptFile: _d, ...review } = committed('review.json');
    const words = review['command'] as string[];
    assert.deepEqual(own, {
      ...review,
      command: [...words.slice(0, -2), '--disable-slash-commands', ...words.slice(-2)],
    });
  },
);

When('I load the committed code.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'code.json'));
});

Then('the tool profile is {string}', function (profile: string) {
  assert.equal(stored<Tool>(this, 'tool').profile, profile);
});

Then('the tool command is exactly {string}', function (command: string) {
  assert.deepEqual(stored<Tool>(this, 'tool').command, command.split(' '));
});

Then('the tool auth proxy upstream is {string}', function (upstream: string) {
  assert.equal(stored<Tool>(this, 'tool').authProxy.upstream, upstream);
});

When('I break a copy of the committed code.json with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed();
  breakIt(broken);
  this.state['broken'] = broken;
});

When('I change a copy of the committed code.json to have two routes', function () {
  const changed = committed();
  changed['authProxy']['routes'] = ['^/v1/messages$', '^/v1/messages/count_tokens$'];
  this.state['changed'] = changed;
});

Then('parsing the changed code.json succeeds', function () {
  assert.doesNotThrow(() => parseTool(stored(this, 'changed')));
});

Then('parsing the broken code.json fails', function () {
  assert.throws(() => parseTool(stored(this, 'broken')));
});

Then('parsing the broken code.json fails with the message {string}', function (message: string) {
  assert.throws(
    () => parseTool(stored(this, 'broken')),
    (error: unknown) =>
      error instanceof Error && error.message.includes(`"message": ${JSON.stringify(message)}`),
  );
});

When(
  'I break a copy of the committed launcher tool {string} with {}',
  function (file: string, defect: string) {
    const breakIt = DEFECTS[defect];
    assert.ok(breakIt, `no defect named "${defect}"`);
    const broken = committed(file);
    breakIt(broken);
    this.state['broken'] = broken;
  },
);

Then(
  'parsing the broken tool fails on its command alone, with the message {string}',
  function (message: string) {
    assert.throws(
      () => parseTool(stored(this, 'broken')),
      (error: unknown) => {
        assert.ok(error instanceof ZodError);
        assert.deepEqual(
          error.issues.map(({ path, message: said }) => ({ path, message: said })),
          [{ path: ['command'], message }],
        );
        return true;
      },
    );
  },
);

When('I load the committed ci-review.json', function () {
  this.state['tool'] = loadTool(join(PKG, 'ci-review.json'));
});

Then('parsing the broken tool succeeds', function () {
  assert.doesNotThrow(() => parseTool(stored(this, 'broken')));
});

When(
  'I give a copy of the committed launcher tool {string} the command {}',
  function (file: string, command: string) {
    const broken = committed(file);
    broken['command'] = JSON.parse(command) as string[];
    this.state['broken'] = broken;
  },
);

When(
  'I give a copy of the committed launcher tool {string} the prompt {string} and the command {}',
  function (file: string, prompt: string, command: string) {
    const broken = committed(file);
    broken['launcherPromptFile'] = prompt;
    broken['command'] = JSON.parse(command) as string[];
    this.state['broken'] = broken;
  },
);
