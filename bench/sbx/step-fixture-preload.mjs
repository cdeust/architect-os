// Only the offline CLI scenario imports this module. Step has no environment switch for a fake provider.
import childProcess from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';

if (['step.ts', 'sbx-sign-in.ts'].includes(process.argv[1]?.split('/').at(-1))) {
  const root = process.env.ARCHITECT_OS_RUNTIME_ROOT;
  // Only the test receipt belongs to a synthetic authority. The native Keychain, SBX session
  // and SRT denials must still resolve the OS account, even under the volume launcher's private HOME.
  const authority = join(root, 'fixture-home/.config/architect-os');
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('/account-home.ts') && context.parentURL?.endsWith('/step-admission.ts')) {
        const source = 'export const hostAuthority = () => ' + JSON.stringify(authority);
        return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  const realExec = childProcess.execFile;
  const offlineExec = function (program, ...args) {
    if (program === '/usr/bin/security') {
      args.at(-1)(null, JSON.stringify({ claudeAiOauth: { accessToken: randomBytes(32).toString('hex') } }));
      return;
    }
    return realExec.call(childProcess, program, ...args);
  };
  const nativeAsync = promisify(realExec);
  offlineExec[promisify.custom] = (program, ...args) =>
    program === '/usr/bin/security'
      ? Promise.resolve({
          stdout: JSON.stringify({ claudeAiOauth: { accessToken: randomBytes(32).toString('hex') } }),
          stderr: '',
        })
      : nativeAsync(program, ...args);
  childProcess.execFile = offlineExec;
  syncBuiltinESMExports();
  const localFetch = globalThis.fetch;
  const issuer = 'https://auth.openai.com',
    api = 'https://api.openai.com/v1',
    id = 'oaiapp_offline';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const bearer = 'fixture-access-' + randomBytes(32).toString('hex');
  let nonce = '',
    calls = 0;
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (bytes, ...args) => {
    const text = String(bytes);
    if (!text.startsWith('Continue with ChatGPT: ')) return write(bytes, ...args);
    if (!process.argv[1].endsWith('/sbx-sign-in.ts')) throw Error('FIXTURE_UNEXPECTED_CONSENT');
    const page = text.trim().split(' ').at(-1);
    if (new URL(page).hostname !== '127.0.0.1') throw Error('FIXTURE_CALLBACK');
    void (async () => {
      const redirect = await localFetch(page, { redirect: 'manual' });
      const auth = new URL(redirect.headers.get('location'));
      nonce = auth.searchParams.get('nonce');
      const callback = new URL(auth.searchParams.get('redirect_uri'));
      if (callback.origin !== new URL(page).origin) throw Error('FIXTURE_CALLBACK');
      callback.search = new URLSearchParams({
        code: 'synthetic',
        state: auth.searchParams.get('state'),
        client_id: id,
      }).toString();
      await localFetch(callback, { redirect: 'error' });
    })().catch(() => {
      process.exitCode = 1;
    });
    return true;
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === issuer + '/.well-known/jwks.json')
      return Response.json({
        keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'offline', alg: 'RS256' }],
      });
    if (url === issuer + '/api/accounts/oauth/token') {
      const token = await new SignJWT({ nonce })
        .setIssuedAt()
        .setSubject('test-user')
        .setIssuer(issuer)
        .setAudience(id)
        .setExpirationTime('5m')
        .setProtectedHeader({ alg: 'RS256', kid: 'offline' })
        .sign(privateKey);
      return Response.json({
        id_token: token,
        token_type: 'bearer',
        access_token: bearer,
        refresh_token: randomBytes(32).toString('hex'),
        expires_in: 300,
        scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
      });
    }
    if (!/^Bearer fixture-access-[a-f0-9]{64}$/.test(init?.headers?.authorization))
      throw Error('FIXTURE_AUTHORITY');
    const builder = process.env.AOS_FIXTURE_MODEL;
    const reviewer = process.env.AOS_FIXTURE_REVIEW_MODEL;
    if (url === api + '/models')
      return Response.json({ models: [builder, reviewer].filter(Boolean).map(slug => ({ visibility: 'list', slug })) });
    if (url !== api + '/responses') throw Error('FIXTURE_ORIGIN');
    const request = JSON.parse(Buffer.from(init.body).toString());
    const reviewing = calls >= 2 && reviewer !== undefined;
    const model = reviewing ? reviewer : builder;
    if (
      request.model !== model ||
      request.reasoning?.effort !== 'medium' ||
      request.store !== false ||
      request.stream !== true
    )
      throw Error('FIXTURE_MODEL');
    calls++;
    const turn = reviewing ? calls - 2 : calls;
    const callId = reviewing ? 'step-read' : 'step-write';
    const reply = request.input.find((i) => i.type === 'function_call_output' && i.call_id === callId);
    if (turn > 2 || (turn === 2 && !reply)) throw Error('FIXTURE_TOOL');
    if (reviewing && turn === 2 && !JSON.stringify(reply.output).includes('read-only review'))
      throw Error('FIXTURE_REVIEW_READ_ONLY');
    const answer = reviewing ? JSON.stringify({verdict:'accept', findings:[],not_checked:[],criteria:[],claims:[]}) : 'Done.';
    const item =
      turn === 1
        ? {
            type: 'function_call',
            name: 'exec_command',
            call_id: callId,
            id: 'fc_1',
            arguments: JSON.stringify({
              cmd: reviewing
                ? 'test "$(cat result.txt)" = "native step patch" && ! touch unwanted-write && printf "read-only review"'
                : 'test -z "\$DBUS_SESSION_BUS_ADDRESS" && test ! -e /run/user/65534/bus && test ! -d "\$HOME/Library/Keychains" && printf \'native step patch\' > result.txt',
            }),
          }
        : {
            type: 'message',
            role: 'assistant',
            id: 'msg_1',
            content: [{ type: 'output_text', text: answer, annotations: [] }],
          };
    const response = { id: 'resp_' + calls, object: 'response', model };
    const events = [
      { type: 'response.created', response: { ...response, status: 'in_progress' } },
      { type: 'response.fixture_extension', response_id: response.id },
      { type: 'response.output_item.done', output_index: 0, item },
      {
        type: 'response.completed',
        response: {
          ...response,
          status: 'completed',
          output: [item],
          usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 },
        },
      },
    ];
    return new Response(
      events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };
}
