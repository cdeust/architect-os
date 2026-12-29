import { constants } from 'node:buffer';
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { DATA_OPS, DATA_OP_NAMES } from '@architect-os/contracts';
import { z } from 'zod';
import { GatewayError } from '../application/errors.js';
import type { TaskRouter } from '../application/task-router.js';

/** What the callback of the modules reaches of the router. */
export type CallbackRouter = Pick<TaskRouter, 'describe' | 'operate' | 'call'>;

/** The data operations a module may call back, with the JSON schema of their input. */
const DATA_TOOLS = DATA_OP_NAMES.map((name) => ({
  name,
  inputSchema: z.toJSONSchema(DATA_OPS[name].input, { io: 'input' }) as { type: 'object' },
}));

function refusal(error: unknown): CallToolResult {
  const code = error instanceof GatewayError ? error.code : 'SERVICE_UNAVAILABLE';
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text: JSON.stringify({ code, message }) }], isError: true };
}

/**
 * The MCP server of one callback, for the call identifier it was presented with (docs/design/platform-v3-srt.md, §2,
 * Identifiant d'appel): a data operation goes to `operate`, any other name is a module address that goes to `call`.
 * The task and the caller come from the identifier, never from an argument.
 */
export function callbackServer(router: CallbackRouter, call: string): Server {
  const server = new Server(
    { name: 'architect-os-gateway-callback', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: DATA_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;
    const args = request.params.arguments ?? {};
    try {
      const answer = Object.hasOwn(DATA_OPS, name)
        ? await router.operate(call, name, args)
        : await router.call({ call }, name, args);
      return {
        content: [{ type: 'text', text: answer.text }],
        // Undefined is dropped on the wire: an answer without structured content has none.
        structuredContent: answer.structured,
        isError: answer.isError,
      };
    } catch (error) {
      return refusal(error);
    }
  });
  return server;
}

/**
 * Resolves once nothing more of a body is kept. The request closes when its body was read or its connection is gone;
 * the response, when it was answered: Node then drops what is left of the body, and may never close the request.
 */
const received = (req: IncomingMessage, res: ServerResponse) =>
  new Promise<void>((resolve) => {
    req.once('close', resolve);
    res.once('close', resolve);
  });

/**
 * The turns at which the bodies of each call are read, one after another: a body waits on its connection, unread, until
 * the one before it is whole. Only the reading has turns: a body that is read is handled beside the others, so that a
 * callback can wait for another one of the same call.
 */
class Turns {
  /** @param last the end of the last body of each call, kept until then. */
  constructor(private readonly last: Map<string, Promise<void>>) {}

  /** Resolves when it is the turn of this body. */
  async wait(call: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const before = this.last.get(call);
    const read = Promise.all([before, received(req, res)]).then(() => {
      if (this.last.get(call) === read) this.last.delete(call);
    });
    this.last.set(call, read);
    await before;
  }
}

/**
 * The callback of the modules over streamable HTTP, `POST /mcp`, listened on 127.0.0.1 only, reached through the srt
 * proxy of the profile `module` (§2, T-38). The bearer is the call identifier of the call the module serves: missing,
 * unknown or invalidated, `401` before any MCP. Stateless: one server and one transport per request, answers in JSON
 * (node_modules/@modelcontextprotocol/sdk/dist/esm/server/streamableHttp.d.ts, `enableJsonResponse`). The identifier is
 * checked when the turn of the body comes: a call that ended meanwhile is `401`, its body unread.
 *
 * @param reading the calls whose bodies are being read; nothing stays there of a call once they are.
 */
export function createCallbackHost(
  router: CallbackRouter,
  reading = new Map<string, Promise<void>>(),
): HttpServer {
  const turns = new Turns(reading);
  return createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(404).end();
      return;
    }
    const call = req.headers.authorization?.match(/^Bearer (.+)/i)?.[1];
    if (call === undefined) {
      res.writeHead(401).end();
      return;
    }
    void turns.wait(call, req, res).then(() => {
      if (router.describe(call) === undefined) {
        res.writeHead(401).end();
        return;
      }
      // In JSON mode the transport keeps no stream once it answered (node_modules/@modelcontextprotocol/sdk/dist/esm/
      // server/webStandardStreamableHttp.js, `close`): the server and the transport are garbage with the request, nothing
      // to close. handleRequest answers its own failures, 500 included (node_modules/@hono/node-server/dist/index.mjs,
      // `getRequestListener`, `handleFetchError`), and a fresh transport always connects: nothing to catch.
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
        // The SDK refuses more than 4 MiB unless told, and takes no infinite size: past this one, no text holds the body.
        maxRequestBodySize: constants.MAX_STRING_LENGTH,
      });
      return callbackServer(router, call)
        .connect(transport)
        .then(() => transport.handleRequest(req, res));
    });
  });
}
