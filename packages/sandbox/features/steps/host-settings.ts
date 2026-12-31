import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { exclusive } from '../../src/host-lock.js';
import { storedAccount } from '../../src/openai-keychain.js';
import { accountHost, installedAccountHost, signInCommand } from '../../src/host-settings.js';
import { sha256 } from '../../src/step-record.js';
import { Then, withFs, type SandboxWorld } from './helpers.js';

const [, SOL] = codexModels;

/** The private directory of an account, and the registration a first sign-in would publish in it. */
function installation(world: SandboxWorld) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'account-settings-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'state', 'openai');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const registration = {
    issuer: 'https://auth.openai.com',
    client_id: 'oaiapp_fixture',
    accountHash: sha256('person'),
  } as const;
  return { root, dir, registration, hostId: 'urn:uuid:fdc4017f-80d8-482b-a4a8-ca52699a2b13' };
}

Then(
  'an interrupted publication of the host settings leaves them readable and the next one possible',
  async function () {
    const { dir, registration, hostId } = installation(this);
    const write = fs.writeFileSync;
    const refusals: [Partial<typeof fs>, object][] = [
      // The disk fills after half of the bytes.
      [
        {
          writeFileSync: (path, data, options) => {
            write(path, String(data).slice(0, String(data).length / 2), options);
            throw Object.assign(Error('no space'), { code: 'ENOSPC' });
          },
        },
        { code: 'ENOSPC' },
      ],
      // The process ends once the bytes are staged.
      [
        {
          renameSync: () => {
            throw Error('interrupted');
          },
        },
        { message: 'interrupted' },
      ],
    ];
    const interrupted = async (operation: () => unknown) => {
      for (const [replaced, refusal] of refusals)
        await withFs(replaced, () => assert.rejects(async () => operation(), refusal));
    };
    await interrupted(() => accountHost(dir));
    assert.throws(() => installedAccountHost(dir), { message: 'OPENAI_SIGN_IN_REQUIRED' });
    const [host, other] = await Promise.all([accountHost(dir), accountHost(dir)]);
    assert.equal(host.hostId, other.hostId);
    await interrupted(() => host.registered(registration));
    assert.throws(() => installedAccountHost(dir), { message: 'OPENAI_SIGN_IN_REQUIRED' });
    await host.registered(registration);
    // The first registration stays: a second account is refused and replaces nothing.
    await assert.rejects(async () => other.registered({ ...registration, accountHash: sha256('other') }), {
      message: 'OPENAI_ACCOUNT_CHANGED',
    });
    const { registered: _, ...installed } = installedAccountHost(dir);
    assert.deepEqual(installed, { hostId: host.hostId, previous: registration });
    assert.deepEqual(settingsOf(dir), ['host-id', 'registration.json']);
  },
);

/** The files of the private directory, without the locks. */
const settingsOf = (dir: string) =>
  fs
    .readdirSync(dir)
    .filter((name) => !name.endsWith('.lock'))
    .sort();
/** A name an earlier version wrote a setting under, before it linked the setting to it. */
const uuid = '.0b8a6a5e-3a5c-4f0e-9d57-0c4f6f0f7c11';

Then(
  'a setting that an interrupted link left with two names is read again under its own name',
  async function () {
    const { dir, registration, hostId } = installation(this);
    const settings = { 'host-id': hostId, 'registration.json': JSON.stringify(registration) };
    // Ended before the link: the setting is still absent, and the next installation publishes it.
    writeFileSync(join(dir, 'host-id' + uuid), 'urn:uuid:unfinished', { mode: 0o600 });
    assert.throws(() => installedAccountHost(dir), { message: 'OPENAI_SIGN_IN_REQUIRED' });
    assert.match((await accountHost(dir)).hostId, /^urn:uuid:[a-f0-9-]{36}$/);
    // Ended after the link, before the first name was removed.
    for (const [name, text] of Object.entries(settings)) {
      rmSync(join(dir, name), { force: true });
      writeFileSync(join(dir, name + uuid), text, { mode: 0o600 });
      linkSync(join(dir, name + uuid), join(dir, name));
    }
    const { registered: _, ...installed } = installedAccountHost(dir);
    assert.deepEqual(installed, { hostId, previous: registration });
    assert.deepEqual(settingsOf(dir), ['host-id', 'registration.json']);
  },
);

Then(
  'a second name that another reader removes first does not stop this one, and any other failure does',
  async function () {
    const { dir, registration, hostId } = installation(this);
    const [setting, second] = [join(dir, 'host-id'), join(dir, 'host-id' + uuid)];
    writeFileSync(join(dir, 'registration.json'), JSON.stringify(registration), { mode: 0o600 });
    writeFileSync(setting, hostId, { mode: 0o600 });
    const { readdirSync, lstatSync, rmSync: remove } = fs;
    const removed = () => remove(second, { force: true });
    const refusal = Object.assign(Error('refused by the disk'), { code: 'EACCES' });
    // Once, since the removal itself may look at the file.
    const onSecond = (act: () => void) => {
      let seen = false;
      return ((path: string, options: object) => {
        const stat = lstatSync(path, options);
        if (path !== second || seen) return stat;
        seen = true;
        act();
        return stat;
      }) as typeof lstatSync;
    };
    const refuse = () => {
      throw refusal;
    };
    const twoNames = async (replaced: Partial<typeof fs>, check: () => void) => {
      linkSync(setting, second);
      await withFs(replaced, async () => check());
    };
    const read = () => assert.equal(installedAccountHost(dir).hostId, hostId);
    const listed = ((path: string) => {
      const names = readdirSync(path);
      removed();
      return names;
    }) as unknown as typeof readdirSync;
    await twoNames({ readdirSync: listed }, read);
    await twoNames({ lstatSync: onSecond(removed) }, read);
    for (const replaced of [{ lstatSync: onSecond(refuse) }, { rmSync: refuse }]) {
      await twoNames(replaced, () => assert.throws(() => installedAccountHost(dir), refusal));
      assert.deepEqual(settingsOf(dir), ['host-id', 'host-id' + uuid, 'registration.json']);
      removed();
    }
    // A setting that is still absent leaves nothing to compare a vanished name with.
    writeFileSync(second, 'urn:uuid:unfinished', { mode: 0o600 });
    rmSync(setting);
    await withFs({ readdirSync: listed, rmSync: refuse }, async () =>
      assert.throws(() => installedAccountHost(dir), { message: 'OPENAI_SIGN_IN_REQUIRED' }),
    );
  },
);

Then(
  'the sign-in command names a setting shared with an unknown file and leaves both names',
  async function () {
    const { root, dir, hostId } = installation(this);
    writeFileSync(join(dir, 'host-id'), hostId, { mode: 0o600 });
    const names = ['host-id.copy', 'host-id-old' + uuid, 'host-id' + uuid + '.bak', 'earlier' + uuid];
    for (const name of names) linkSync(join(dir, 'host-id'), join(dir, name));
    // The right name, but another file.
    const unrelated = 'host-id' + uuid;
    writeFileSync(join(dir, unrelated), hostId, { mode: 0o600 });
    const logs: string[] = [];
    const proc = {
      argv: ['node', 'openai-sign-in.ts', SOL],
      env: { ARCHITECT_OS_RUNTIME_ROOT: root },
      stdout: { write: () => assert.fail('a refused host signed in') },
      stderr: { write: (s: string) => logs.push(s) },
    } as unknown as NodeJS.Process;
    assert.equal(await signInCommand(proc, () => assert.fail('a refused host opened its account')), 1);
    assert.deepEqual(logs.splice(0), ['OpenAI sign-in failed: OPENAI_HOST_SETTING.\n']);
    assert.deepEqual(settingsOf(dir), ['host-id', unrelated, ...names].sort());
    // Only a code of this host is shown, never the words of a service.
    for (const name of names) rmSync(join(dir, name));
    for (const failure of [
      Error('private OPENAI_REFUSED'),
      Error('OPENAI_REFUSED private'),
      { message: 'OPENAI_REFUSED' },
    ])
      assert.equal(
        await signInCommand(proc, () => ({
          signIn: async () => {
            throw failure;
          },
          close: () => {},
        })),
        1,
      );
    assert.deepEqual(logs, Array(3).fill('OpenAI sign-in failed.\n'));
  },
);

Then('an exposed lock of the settings or of a sign-in is refused by its name', async function () {
  const { dir, registration, hostId } = installation(this);
  const expose = (name: string) => {
    writeFileSync(join(dir, name), '', { mode: 0o600 });
    chmodSync(join(dir, name), 0o644);
  };
  expose('settings.lock');
  await assert.rejects(accountHost(dir), { message: 'OPENAI_HOST_SETTING' });
  assert.deepEqual(settingsOf(dir), []);
  expose('sign-in.lock');
  const account = storedAccount(
    {
      hostId,
      previous: registration,
      registered: () => assert.fail(),
      consentPage: () => assert.fail('the browser was asked without the lock'),
    },
    SOL,
    dir,
    () => ({
      getPassword: () => null,
      setPassword: () => assert.fail(),
      deletePassword: () => assert.fail(),
    }),
    async () => assert.fail('unexpected request'),
  );
  await assert.rejects(account.signIn(new AbortController().signal), { message: 'OPENAI_ACCOUNT_LOCK' });
  account.close();
});

Then(
  '{string} waiting for another command says so only while a sign-in is open',
  async function (command: string) {
    const { dir, registration, hostId } = installation(this);
    const model = SOL;
    const saved = JSON.stringify({
      binding: { id: registration.client_id, subject: registration.accountHash, nonce: 'fixture', iat: 1 },
      access: 'fixture-access',
      refresh: 'fixture-refresh',
      idToken: 'fixture-id',
      expires: Number.MAX_SAFE_INTEGER,
      scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
      verifiedModel: model,
    });
    const store = () => ({
      getPassword: () => saved,
      setPassword: () => assert.fail('unexpected write'),
      deletePassword: () => assert.fail('unexpected revocation'),
    });
    const stderr = mock.method(process.stderr, 'write', () => true);
    this.cleanups.push(() => stderr.mock.restore());
    const said = () => stderr.mock.calls.map((call) => String(call.arguments[0]));
    const open = (consentPage?: (url: string) => void) => {
      const session = storedAccount(
        { hostId, previous: registration, registered: () => assert.fail(), consentPage },
        model,
        dir,
        store,
        async () => Response.json({ models: [{ slug: model, visibility: 'list' }] }),
      );
      this.cleanups.push(session.close);
      return session;
    };
    const signal = new AbortController().signal;
    let asked = 0;
    const run = (session: ReturnType<typeof open>): Promise<unknown> =>
      command === 'ready'
        ? session.ready()
        : command === 'catalogue'
          ? session.catalogue()
          : command === 'access'
            ? session.access(signal)
            : session.signIn(signal);
    // Another command renews the grant: it ends by itself, and there is nothing for the operator to do.
    const duringRenewal = async (signedInBefore: boolean) => {
      const before = said().length;
      let renewed!: () => void;
      const renewal = exclusive(
        join(dir, 'rotation.lock'),
        'FIXTURE',
        () => new Promise<void>((r) => (renewed = r)),
      );
      const session = open(() => {
        asked++;
        session.close();
      });
      const answer = run(session).catch((error: Error) => error);
      await delay(350);
      assert.equal(said().length, before);
      assert.equal(fs.existsSync(join(dir, 'sign-in.lock')), signedInBefore, 'the lock of a sign-in');
      renewed();
      await renewal;
      const result = await answer;
      if (command === 'second sign-in') assert.equal((result as Error).message, 'OPENAI_CONSENT_CANCELLED');
    };
    await duringRenewal(false);
    // Now a sign-in stays open: its browser has not answered.
    let shown!: () => void;
    const page = new Promise<void>((r) => (shown = r));
    const signIn = open(() => shown());
    const consent = signIn.signIn(signal).catch((error: Error) => error.message);
    await page;
    const waiting = open(() => {
      asked++;
      waiting.close();
    });
    const second = run(waiting).catch((error: Error) => error);
    await delay(350);
    // Said once, whatever the wait lasts, and the command goes on once the sign-in ends.
    assert.deepEqual(said(), [
      'Waiting for the ChatGPT sign-in that another command left open. Finish it in the browser, or stop that command.\n',
    ]);
    signIn.close();
    assert.equal(await consent, 'OPENAI_CONSENT_CANCELLED');
    const result = await second;
    if (command === 'ready') assert.equal(result, true);
    if (command === 'catalogue') assert.deepEqual(result, [model]);
    if (command === 'access') assert.equal(result, 'fixture-access');
    // The lock of a sign-in that ended stays on the disk, and no longer says that one is open.
    await duringRenewal(true);
    assert.equal(asked, command === 'second sign-in' ? 3 : 0);
    assert.equal(said().length, 1);
  },
);
