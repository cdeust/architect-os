// The pages of a pending action of Spec (`get_pipeline_state`, format `action`): a batch of model turns read page by
// page by its invocation offset, a write read by its content offset and checked against its digest. Every page must be
// the same action of the same run, at the offset the previous page named, or the reading is refused by name.
import { createHash } from 'node:crypto';
import { specActionPage, type SpecHostAction, type SpecInvocation } from '@architect-os/contracts';

type Write = Extract<SpecHostAction, { kind: 'write_file' }>;
type ShaPage = ReturnType<typeof specActionPage.parse>;
type ReadPage = (offset: { invocation_offset: number } | { content_offset: number }) => Promise<ShaPage>;

/** The one producer call the pages need. */
export type PageCall = (tool: 'get_pipeline_state', args: Record<string, unknown>) => Promise<string>;

const fileDigest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

async function readWrite(request: ReadPage, first: ShaPage, write: Write): Promise<Write> {
  const { run_id, __page: initial } = first;
  if (write.content_sha256 === undefined) {
    // Older pinned producers describe every unsliced non-batch action with zero units.
    if (
      initial.action_sha256 !== undefined ||
      initial.count !== 0 ||
      initial.total !== 0 ||
      initial.next_offset !== null
    )
      throw Error('SPEC_ACTION_PAGE_INVALID');
    return write;
  }
  if (initial.action_sha256 === undefined) throw Error('SPEC_ACTION_PAGE_INVALID');
  const chunks: string[] = [];
  let page = first;
  let offset = 0;
  for (;;) {
    const { action, __page: cursor } = page;
    if (
      page.run_id !== run_id ||
      cursor.action_sha256 !== initial.action_sha256 ||
      cursor.total !== initial.total ||
      cursor.offset !== offset
    )
      throw Error('SPEC_ACTION_PAGE_CHANGED');
    switch (action.kind) {
      case 'write_file':
        if (action.path !== write.path || action.content_sha256 !== write.content_sha256)
          throw Error('SPEC_ACTION_PAGE_CHANGED');
        if (cursor.count !== action.content.length) throw Error('SPEC_ACTION_PAGE_INVALID');
        chunks.push(action.content);
        break;
      default:
        throw Error('SPEC_ACTION_PAGE_CHANGED');
    }
    const end = offset + cursor.count;
    const next = cursor.next_offset;
    if (next === null) {
      if (end !== initial.total) throw Error('SPEC_ACTION_PAGE_INVALID');
      break;
    }
    if (next <= offset || next >= initial.total || next !== end) throw Error('SPEC_ACTION_PAGE_INVALID');
    offset = next;
    page = await request({ content_offset: offset });
  }
  const content = chunks.join('');
  if (fileDigest(content) !== write.content_sha256) throw Error('SPEC_WRITE_DIGEST_MISMATCH');
  return { ...write, content };
}

export async function pendingAction(call: PageCall, run_id: string): Promise<SpecHostAction> {
  const request: ReadPage = async (offset) =>
    specActionPage.parse(
      JSON.parse(await call('get_pipeline_state', { run_id, format: 'action', ...offset })),
    );
  // Zero invocation offset is understood by both generations, even before we know the action kind.
  const page = await request({ invocation_offset: 0 });
  if (page.run_id !== run_id || page.__page.offset !== 0) throw Error('SPEC_ACTION_RUN_MISMATCH');
  if (page.action.kind === 'write_file') return readWrite(request, page, page.action);
  if (page.action.kind !== 'spawn_subagents') {
    if (page.__page.next_offset !== null) throw Error('SPEC_ACTION_PAGE_INVALID');
    return page.action;
  }
  const batch = { ...page.action, invocations: [] as SpecInvocation[] };
  const total = page.__page.total;
  let action = page.action;
  let paging = page.__page;
  for (;;) {
    if (paging.count !== action.invocations.length || paging.total !== total)
      throw Error('SPEC_ACTION_PAGE_INVALID');
    batch.invocations.push(...action.invocations);
    const offset = paging.next_offset;
    if (offset === null) break;
    if (offset !== batch.invocations.length || offset >= total) throw Error('SPEC_ACTION_PAGE_INVALID');
    const next = await request({ invocation_offset: offset });
    if (
      next.run_id !== run_id ||
      next.__page.offset !== offset ||
      next.__page.action_sha256 !== page.__page.action_sha256
    )
      throw Error('SPEC_ACTION_PAGE_CHANGED');
    switch (next.action.kind) {
      case 'spawn_subagents':
        if (next.action.batch_id !== batch.batch_id || next.action.purpose !== batch.purpose)
          throw Error('SPEC_ACTION_PAGE_CHANGED');
        action = next.action;
        paging = next.__page;
        break;
      default:
        throw Error('SPEC_ACTION_PAGE_CHANGED');
    }
  }
  if (
    batch.invocations.length !== total ||
    new Set(batch.invocations.map((item) => item.invocation_id)).size !== total
  )
    throw Error('SPEC_ACTION_PAGE_INVALID');
  return batch;
}
