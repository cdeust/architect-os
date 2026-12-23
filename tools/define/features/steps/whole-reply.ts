import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import {
  driveHostedDefine,
  driveHostedPlan,
  driveSpec,
  type SpecHost,
} from '../../src/application/drive-spec.js';
import { wholeReply, type Piece } from '../../src/application/whole-reply.js';
import { exchange as defineExchange } from './hosted-define.js';
import { exchange as planExchange } from './hosted-plan.js';
import { fixture, passedProducer } from './spec-host-recovery.js';

type World = IWorld & { state: Record<string, unknown> };
interface Reading {
  text: string;
  size: number;
  change: string;
  /** The offsets asked, in order; the first reading names none. */
  asked: (number | undefined)[];
  end?: unknown;
}
const readingOf = (world: World) => world.state['reading'] as Reading;
const run_id = 'run_a_1';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const pieceAt = (run: string, text: string, size: number, offset: number) => {
  const slice = text.slice(offset, offset + size);
  const end = offset + slice.length;
  return {
    run_id: run,
    text: slice,
    __page: {
      offset,
      count: slice.length,
      total: text.length,
      next_offset: end < text.length ? end : null,
      text_sha256: sha(text),
    },
  };
};
type Answer = ReturnType<typeof pieceAt>;

/** What the producer gives in place of a piece, which it is given with its offset. */
const CHANGES: Record<string, (answer: Answer, offset: number) => unknown> = {
  nothing: (answer) => answer,
  'the piece of another run': (answer) => ({ ...answer, run_id: 'run_b_2' }),
  'a second piece of another text': (answer, offset) => paged(answer, offset > 0 && { text_sha256: sha('') }),
  'a second piece of a longer text': (answer, offset) => paged(answer, offset > 0 && { total: 11 }),
  'a first piece that is not the first': (answer) => paged(answer, { offset: 1 }),
  'a piece longer than it says': (answer) => paged(answer, { count: 3 }),
  'a next piece that leaves some text out': (answer) => paged(answer, { next_offset: 5 }),
  'a next piece that starts again': (answer) => paged(answer, { next_offset: 0 }),
  'the first piece twice': (answer, offset) => paged(answer, offset > 0 && { offset: 0 }),
  'an empty second piece': (answer, offset) =>
    offset > 0 ? paged({ ...answer, text: '' }, { count: 0 }) : answer,
  'a refusal in place of the second piece': (answer, offset) =>
    offset > 0 ? { error: { code: 'run_not_found' } } : answer,
  'one more piece after the last': (answer, offset) => paged(answer, offset === 8 && { next_offset: 10 }),
  'a last piece before the end of the text': (answer, offset) =>
    paged(answer, offset > 0 && { next_offset: null }),
  'another letter in the last piece': (answer, offset) => (offset === 8 ? { ...answer, text: 'zz' } : answer),
};
const paged = (answer: Answer, change: Partial<Answer['__page']> | false): Answer => ({
  ...answer,
  __page: { ...answer.__page, ...change },
});

Given(
  'a text of {int} characters that the producer gives by pieces of {int}',
  function (this: World, length: number, size: number) {
    // Two code units for one character in ten: an offset counts code units.
    const text = 'abcdefgh😀'.repeat(Math.ceil(length / 10)).slice(0, length);
    this.state['reading'] = { text, size, change: 'nothing', asked: [] } satisfies Reading;
  },
);
Given(/^the producer gives (.+)$/, function (this: World, change: string) {
  assert.ok(Object.hasOwn(CHANGES, change), change);
  readingOf(this).change = change;
});
async function read(reading: Reading, answer: (piece: Piece) => string): Promise<void> {
  reading.end = await wholeReply(run_id, async (piece) => {
    reading.asked.push(piece.text_offset);
    return answer(piece);
  }).catch((error: unknown) => error);
}
When('the host reads it whole', function (this: World) {
  const reading = readingOf(this);
  const { text, size, change } = reading;
  return read(reading, ({ text_offset: offset = 0 }) =>
    JSON.stringify(CHANGES[change]!(pieceAt(run_id, text, size, offset), offset)),
  );
});
When(/^the host reads the reply (.+)$/, function (this: World, text: string) {
  this.state['reading'] = { text, size: 0, change: 'nothing', asked: [] } satisfies Reading;
  return read(readingOf(this), () => text);
});
Then(
  'it has the text of the producer, after {int} readings, each from where the one before it ended',
  function (this: World, readings: number) {
    const { text, size, asked, end } = readingOf(this);
    assert.ok(end === text);
    assert.deepEqual(asked, [
      undefined,
      ...Array.from({ length: readings - 1 }, (_, index) => size * (index + 1)),
    ]);
  },
);
Then('it has that reply, after 1 reading', function (this: World) {
  const { text, asked, end } = readingOf(this);
  assert.equal(end, text);
  assert.deepEqual(asked, [undefined]);
});
Then(
  'the reading is refused with {string}, after {int} readings',
  function (this: World, code: string, readings: number) {
    const { asked, end } = readingOf(this);
    assert.deepEqual([(end as Error).message, asked.length], [code, readings]);
  },
);

/** The producer of a scenario, which gives by pieces every document that a plan is made of. */
function givenByPieces(host: SpecHost, size: number): () => number {
  const { call } = host;
  let pieces = 0;
  host.call = async (tool, { text_offset = 0, ...args }) => {
    const reply = await call(tool, args);
    if (tool !== 'get_pipeline_state' || args['format'] === 'action') return reply;
    pieces++;
    return JSON.stringify(pieceAt(String(args['run_id']), reply, size, Number(text_offset)));
  };
  return () => pieces;
}
const RUNS: Record<
  string,
  () => { host: SpecHost; drive: () => Promise<unknown>; files: Map<string, string> }
> = {
  'a hosted Define': () => {
    const { host, config, files } = defineExchange('clear');
    return { host, files, drive: () => driveHostedDefine(host, config) };
  },
  'a hosted Plan': () => {
    const { host, config, source, files } = planExchange('');
    const admission = { binding: 'c'.repeat(64), admission_sha256: 'd'.repeat(64) };
    return { host, files, drive: () => driveHostedPlan(host, config, source, false, admission) };
  },
  'a workstation run': () => {
    const { host, config, files } = fixture();
    host.call = passedProducer(config, 'reviewed').call;
    return { host, files, drive: () => driveSpec(host, config, false) };
  },
};
Then(
  /^(a .+) whose documents come by pieces of (\d+) characters ends as with one answer$/,
  async (name: string, size: number) => {
    const [one, many] = [RUNS[name]!(), RUNS[name]!()];
    const pieces = givenByPieces(many.host, size);
    assert.deepEqual(await many.drive(), await one.drive());
    assert.deepEqual([...many.files], [...one.files]);
    assert.ok(pieces() > 10, `${pieces()} pieces`);
  },
);
