import { createInterface } from 'node:readline';

// source: modelcontextprotocol.io/specification, the published revisions whose initialize, ping and tools messages are
// the ones below. A client that asks for another one is answered with the latest, as "Version Negotiation" says.
const REVISIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// source: JSON-RPC 2.0, section 5.1.
const PARSE = -32700;
const REQUEST = -32600;
const METHOD = -32601;
const PARAMS = -32602;
// source: Claude Code ends a call of a stdio server after 30 minutes without an answer or a progress message
// (code.claude.com/docs/en/mcp). A message a minute keeps a long Step alive and shows that it goes on.
const PROGRESS_MS = 60_000;

const TYPES = {
  string: (value) => typeof value === 'string',
  boolean: (value) => typeof value === 'boolean',
  integer: (value) => Number.isSafeInteger(value),
  array: (value) => Array.isArray(value),
  object: (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
};

/** Why a value is not in the shape of a schema of `tools.mjs`, or undefined: the words those schemas use, no others. */
export function refusalOf(schema, value, at = 'arguments') {
  if (!TYPES[schema.type](value)) return `${at} is not of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at} is not one of ${schema.enum.join(', ')}`;
  if (schema.pattern && !new RegExp(schema.pattern).test(value))
    return `${at} does not match ${schema.pattern}`;
  if (schema.minLength > 0 && value.length < schema.minLength) return `${at} is empty`;
  if (schema.minimum !== undefined && value < schema.minimum) return `${at} is less than ${schema.minimum}`;
  if (schema.type === 'array') {
    return value.map((item, index) => refusalOf(schema.items, item, `${at}[${index}]`)).find(Boolean);
  }
  if (schema.type !== 'object') return undefined;
  const lacks = schema.required.find((name) => value[name] === undefined);
  if (lacks !== undefined) return `${at}.${lacks} is required`;
  return Object.entries(value)
    .map(([name, inner]) =>
      Object.hasOwn(schema.properties, name)
        ? refusalOf(schema.properties[name], inner, `${at}.${name}`)
        : `${at}.${name} is unknown`,
    )
    .find(Boolean);
}

/** The answer of a tool: what the command printed, then what it said on its standard error. */
const contentOf = ({ status, stdout, stderr }) => ({
  content: [{ type: 'text', text: [stdout, stderr].filter(Boolean).join('\n') || `exit ${status}` }],
  // 0 is a result and 1 an outcome the person decides on (a question, a Step that no pass improved): the engine refuses
  // or fails with anything else, a signal included.
  isError: status !== 0 && status !== 1,
});

/**
 * An MCP server over two streams, one JSON message a line. `call(tool, input, {say, own})` runs a tool: `say` tells the
 * client where it is, `own` hands over what stops it. A cancelled call, the end of the input and `signal` stop what still
 * runs. Resolves when the input has ended and every call has.
 */
export async function serve({ input, output, server, tools, call, every = PROGRESS_MS, signal }) {
  const running = new Map();
  const send = (message) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const fail = (id, code, message) => send({ id, error: { code, message } });

  async function answer(id, { name, arguments: given = {}, _meta }) {
    const tool = tools.find((each) => each.name === name);
    if (tool === undefined) return fail(id, PARAMS, `unknown tool: ${name}`);
    const refused = refusalOf(tool.inputSchema, given);
    if (refused !== undefined) return fail(id, PARAMS, refused);
    const started = performance.now();
    let last = tool.name;
    const say = (message = last) => {
      last = message;
      if (_meta?.progressToken === undefined) return;
      const progress = Math.round(performance.now() - started) / 1000;
      const params = { progressToken: _meta.progressToken, progress, message };
      send({ method: 'notifications/progress', params });
    };
    const entry = { stops: new Set(), cancelled: false };
    const own = (stop) => (entry.cancelled ? stop() : entry.stops.add(stop));
    running.set(id, entry);
    const clock = setInterval(say, every);
    let result;
    try {
      result = contentOf(await call(tool, given, { say, own }));
    } catch (error) {
      result = { content: [{ type: 'text', text: error.message }], isError: true };
    } finally {
      clearInterval(clock);
      running.delete(id);
    }
    // The answer of a cancelled call is not awaited any more.
    if (!entry.cancelled) send({ id, result });
  }

  const cancel = (entry) => {
    entry.cancelled = true;
    for (const stop of entry.stops) stop();
  };

  function receive({ id, method, params = {} }) {
    switch (method) {
      case 'initialize': {
        const protocolVersion = REVISIONS.includes(params.protocolVersion)
          ? params.protocolVersion
          : REVISIONS[0];
        return send({ id, result: { protocolVersion, capabilities: { tools: {} }, ...server } });
      }
      case 'ping':
        return send({ id, result: {} });
      case 'tools/list':
        return send({
          id,
          result: {
            tools: tools.map(({ name, description, inputSchema, annotations }) => ({
              name,
              description,
              inputSchema,
              annotations,
            })),
          },
        });
      case 'tools/call':
        return answer(id, params);
      case 'notifications/cancelled':
        return running.has(params.requestId) && cancel(running.get(params.requestId));
      default:
        return id === undefined ? undefined : fail(id, METHOD, `unknown method: ${method}`);
    }
  }

  const calls = new Set();
  for await (const line of createInterface({ input, signal, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      fail(null, PARSE, 'not a JSON message');
      continue;
    }
    if (!TYPES.object(message) || typeof message.method !== 'string') {
      // An answer to a request: this server asks none.
      if (!TYPES.object(message) || !('result' in message || 'error' in message))
        fail(null, REQUEST, 'not a request');
      continue;
    }
    if (message.params !== undefined && !TYPES.object(message.params)) {
      if (message.id !== undefined) fail(message.id, REQUEST, 'params is not an object');
      continue;
    }
    const done = Promise.resolve(receive(message)).finally(() => calls.delete(done));
    calls.add(done);
  }
  for (const entry of running.values()) cancel(entry);
  await Promise.all(calls);
}
