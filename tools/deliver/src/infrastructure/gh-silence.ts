import { STATUS_CODES } from 'node:http';
import type { runToEnd } from './host-process.js';

// Why the GitHub client failed: a question to ask again, or a refusal (`GhForge`, gh-forge.ts; journal §494).

/** `gh` ends with 1 when a request failed; its other codes, 4 without a credential, are not about the forge. https://cli.github.com/manual/gh_help_exit-codes */
const REQUEST_FAILED = 1;

/** The forge gave no answer of its own: its servers failed, a limit of requests is reached, or the network is down. */
export class Unanswered extends Error {}

/** What the client printed, and the code it ended with. */
export type ClientAnswer = NonNullable<ReturnType<typeof runToEnd>>;

/** What `gh` says when no connection was made or it was cut: its own sentence and those of Go. */
const NO_CONNECTION = [
  /error connecting to |\bEOF$|unexpected end of JSON input/m,
  /connection (refused|reset by peer|timed out|lost)|operation timed out|broken pipe/,
  /network is (unreachable|down)|no route to host/,
  /i\/o timeout|handshake timeout|deadline exceeded|GOAWAY|stream error|server closed idle connection/,
];

/** A status that another question can change: a server or a proxy that failed, or that is asked too soon. */
const LATER = /5\d\d|408|429/;

/** The status a proxy refused or failed with, by the words of the standard: Go gives them alone, behind the address. */
function proxyStatus(words: string): string | undefined {
  const said = /"": (.+)/.exec(words)?.[1];
  return Object.keys(STATUS_CODES).find((code) => STATUS_CODES[code] === said);
}

/**
 * Whether the client failed because the forge gave no answer. `gh api` ends its words with the status of
 * an answer, `gh: Not Found (HTTP 404)` or `gh: HTTP 502`: a server that failed (5xx) and a request made too soon
 * after others (408, 429, or a text that names the limit) can be asked again, every other status is a refusal, a
 * certificate that is not accepted too. The addresses that Go quotes are left out: they hold the name of the step.
 *
 * Some answers leave no status: a body cut on its way, a 502 that is not the JSON it says. As for git (`isSilence` of
 * git-repository.ts), `answered` decides without knowing each word: once the forge has answered this process, a failure
 * without a status is the network. Before, only the words known here are, and any other stops. The words were read on
 * gh 2.108.0 in front of a local server.
 * https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 */
export function isSilence({ status, err }: ClientAnswer, answered: boolean): boolean {
  if (status !== REQUEST_FAILED) return false;
  const words = err.replace(/"[^"\n]*"/g, '""');
  const code = /HTTP (\d{3})\)?$/m.exec(words)?.[1] ?? proxyStatus(words);
  if (code !== undefined) return LATER.test(code) || /rate limit/i.test(words);
  if (words.includes('certificate')) return false;
  return answered || NO_CONNECTION.some((known) => known.test(words));
}

/** What `ask` gives, or 'unanswered' when the forge said nothing. A refusal still throws. */
export function orSilence<T>(ask: () => T): T | 'unanswered' {
  try {
    return ask();
  } catch (error) {
    if (error instanceof Unanswered) return 'unanswered';
    throw error;
  }
}
