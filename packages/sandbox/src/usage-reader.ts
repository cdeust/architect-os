import { fieldReader, type FieldReader } from './json-fields.js';
import { ERROR_BODY_BOUND, errorTypeOf, modelOf, type RequestSecrets } from './upstream-reason.js';

/** What an answer of the Messages API says it used: its model and its tokens, or the type of its error; no content. */
export interface Usage {
  /** `error.type` d'une réponse en erreur : un identifiant tel quel, tout autre texte borné et cité (`errorTypeOf`). */
  error_type?: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  /** Of `cache_creation_input_tokens`, those written for five minutes, and those for an hour: each has its price. */
  ephemeral_5m_input_tokens?: number;
  ephemeral_1h_input_tokens?: number;
}

/** Reads the usage of an answer as its bytes come, and holds nothing of its content (issue 333). */
export interface UsageReader {
  /** Takes the next bytes of the answer, cut anywhere. */
  add(bytes: Buffer): void;
  /** Once the answer ended, what it used: nothing for an answer that is not JSON, or that says nothing of it. */
  end(): Usage;
}

/** Each count, and where `usage` holds it. source: @anthropic-ai/sdk, resources/messages/messages.d.ts, `Usage`. */
const COUNTS = [
  ['input_tokens'],
  ['output_tokens'],
  ['cache_read_input_tokens'],
  ['cache_creation_input_tokens'],
  ['cache_creation', 'ephemeral_5m_input_tokens'],
  ['cache_creation', 'ephemeral_1h_input_tokens'],
] as const;

/** The counts among `values`, in the order of `COUNTS`. One that is not a whole number from zero up is no count. */
const countsOf = (values: readonly unknown[]): Usage =>
  Object.fromEntries(
    COUNTS.map((place, at) => [place.at(-1), values[at]]).filter(
      ([, value]) => Number.isSafeInteger(value) && (value as number) >= 0,
    ),
  ) as Usage;

/** A JSON answer: a message, or an error. */
function messageReader(secrets: RequestSecrets): UsageReader {
  const fields = fieldReader(
    [['model'], ['error', 'type'], ...COUNTS.map((place) => ['usage', ...place])],
    ERROR_BODY_BOUND,
  );
  return {
    add: (bytes) => fields.add(bytes),
    end: () => {
      const [model, type, ...counts] = fields.end();
      const errorType = errorTypeOf(type, secrets);
      return {
        ...modelOf(model, secrets),
        ...(errorType === undefined ? {} : { error_type: errorType }),
        ...countsOf(counts),
      };
    },
  };
}

const LINE_FEED = 0x0a;
const DATA = Buffer.from('data:');
/** Where an event names its type, its model and its counts. */
const OF_EVENT = [
  ['type'],
  ['message', 'model'],
  ...COUNTS.map((place) => ['message', 'usage', ...place]),
  ...COUNTS.map((place) => ['usage', ...place]),
];

/**
 * An answer in server-sent events: `message_start` names the model and the first counts, each `message_delta` the
 * counts since the start. source: docs.claude.com, "Streaming messages", "Event types". An event is one `data:` line.
 */
function eventsReader(secrets: RequestSecrets): UsageReader {
  let usage: Usage = {};
  /** The first bytes of the line, up to as many as `data:` has. */
  let start = Buffer.alloc(0);
  let event: FieldReader | undefined;
  const part = (bytes: Buffer): void => {
    const missing = DATA.length - start.length;
    if (missing > 0) {
      start = Buffer.concat([start, bytes.subarray(0, missing)]);
      if (start.equals(DATA)) event = fieldReader(OF_EVENT, ERROR_BODY_BOUND);
    }
    event?.add(bytes.subarray(missing));
  };
  const ended = (): void => {
    if (event !== undefined) {
      const [type, model, ...counts] = event.end();
      if (type === 'message_start') usage = { ...usage, ...modelOf(model, secrets), ...countsOf(counts) };
      if (type === 'message_delta') usage = { ...usage, ...countsOf(counts.slice(COUNTS.length)) };
    }
    event = undefined;
    start = Buffer.alloc(0);
  };
  return {
    add: (bytes) => {
      let from = 0;
      for (let feed = bytes.indexOf(LINE_FEED); feed !== -1; feed = bytes.indexOf(LINE_FEED, from)) {
        part(bytes.subarray(from, feed));
        ended();
        from = feed + 1;
      }
      part(bytes.subarray(from));
    },
    end: () => {
      ended();
      return usage;
    },
  };
}

/** The reader of an answer of this content type. `secrets`, the credentials of its request, are in nothing it gives. */
export const usageReader = (contentType: string, secrets: RequestSecrets): UsageReader =>
  contentType.includes('text/event-stream') ? eventsReader(secrets) : messageReader(secrets);
