import { request, type IncomingHttpHeaders } from 'node:http';

/** The answer to a held request: status, headers and whole body. */
export interface HeldAnswer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** The headers of a request. */
export type RequestHeaders = Record<string, string>;

/** A request whose headers are sent, and whose body waits for `send`. */
export interface Held {
  send(): Promise<HeldAnswer>;
}

/**
 * Sends the headers of one POST with `Expect: 100-continue` and resolves once the relay asked for the body: a server
 * that does not listen for `checkContinue` answers `100 Continue` itself and emits `request`
 * (https://nodejs.org/docs/latest-v26.x/api/http.html, « Event: 'checkContinue' »), so the relay has judged the key at
 * its entry and is waiting for the body. An `Expect` header sends the headers at once, and `continue` is the event of
 * the client that the server asked for the body (node_modules/@types/node/http.d.ts, `http.request` and
 * `ClientRequestEventMap`). The one helper of the scenarios of the relay, for the proxy of 1a.0 and for the broker.
 */
export const holdRequest = (port: number, path: string, headers: RequestHeaders, body: string) =>
  new Promise<Held>((asked, failed) => {
    let answered: (answer: HeldAnswer) => void = () => undefined;
    const answer = new Promise<HeldAnswer>((done) => (answered = done));
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: { ...headers, expect: '100-continue' },
        // A connection of its own: a pooled one would outlive a relay that closed.
        agent: false,
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', () => answered({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
      },
    );
    req.on('error', failed);
    req.on('continue', () => asked({ send: () => (req.end(body), answer) }));
  });
