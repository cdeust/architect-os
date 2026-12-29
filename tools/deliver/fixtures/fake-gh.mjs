// A stand-in for the GitHub client, for the contract of `Forge` and the scenarios of the command (features/steps/gh-fixture.ts).
//   node fake-gh.mjs <answers file> api <arguments...>
// The answers file is a JSON object: the arguments after `api`, joined by a space, to
//   { "exit": <code, 0 when absent>, "stdout": <text>, "stderr": <text>, "then": <answers that replace the same keys once this one is given> }.
// Without `stderr`, a failure whose body holds a status says it as gh does: `gh: <message> (HTTP <status>)`.
// An answer with `"signal": true` ends the client on a signal, as a client killed would end.
// A call that starts with `--paginate --slurp` can be planned without these two arguments: `stdout` is then its page, or
// its pages separated by a comma, and is printed in the array that `--slurp` puts around them.
// A key that is not there is looked for without its query string, then, for a call that starts with `--method POST`, as
// those three arguments alone (its fields hold a whole body). A POST nobody planned is accepted and answers `{}`; any
// other call that nobody planned exits 1 and prints nothing. Each argv received (after the answers file) is appended,
// one line, as a JSON array, to `<answers file>.argv`; the names of its environment, sorted and joined by a space, one
// line, to `<answers file>.env` (macOS adds `__CF_USER_TEXT_ENCODING` to every process it starts: it is left out).
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const [file, ...args] = process.argv.slice(2);
appendFileSync(`${file}.argv`, `${JSON.stringify(args)}\n`);
appendFileSync(
  `${file}.env`,
  `${Object.keys(process.env)
    .filter((name) => name !== '__CF_USER_TEXT_ENCODING')
    .sort()
    .join(' ')}\n`,
);
if (args.includes('--input')) appendFileSync(`${file}.stdin`, readFileSync(0, 'utf8') + '\n');
const answers = JSON.parse(readFileSync(file, 'utf8'));
const key = args.slice(1).join(' ');
const post = args[1] === '--method' && args[2] === 'POST' ? answers[args.slice(1, 4).join(' ')] : undefined;
const list = key.replace(/^--paginate --slurp /, '');
const exact = answers[key] ?? answers[key.split('?')[0]];
const page = list === key ? undefined : (answers[list] ?? answers[list.split('?')[0]]);
const planned = exact ?? (page && { ...page, stdout: `[${page.stdout ?? ''}]` }) ?? post;
let answer = planned ?? (args.includes('POST') ? { stdout: '{}' } : { exit: 1 });
// Only marked fixture bodies echo the raw field, once at creation. Persist that value in the planned
// list responses, so a later request cannot change what the first POST stored.
const body = args.find((arg) => arg.startsWith('body='));
if (post && body && args[3].endsWith('/pulls')) {
  const submitted = JSON.stringify(body.slice('body='.length));
  answer = JSON.parse(
    JSON.stringify(answer, (name, value) =>
      name === 'stdout' && typeof value === 'string'
        ? value.replaceAll('"@fixture:posted-body@"', () => submitted)
        : value,
    ),
  );
}
if (answer.signal) process.kill(process.pid, 'SIGKILL');
process.stdout.write(answer.stdout ?? '');
const status = answer.exit && /"status":\s*"(\d{3})"/.exec(answer.stdout ?? '')?.[1];
const message = /"message":\s*"([^"]*)"/.exec(answer.stdout ?? '')?.[1];
process.stderr.write(answer.stderr ?? (status ? `gh: ${message} (HTTP ${status})\n` : ''));
if (answer.then !== undefined) writeFileSync(file, JSON.stringify({ ...answers, ...answer.then }));
process.exitCode = answer.exit ?? 0;
