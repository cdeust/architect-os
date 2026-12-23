import assert from 'node:assert/strict';
import type { Change, Environment } from '../../src/domain/channel.js';
import type { HeldForge } from '../../src/infrastructure/in-memory-forge.js';

/** The part of GitHub the adapter calls, over what a scenario holds. A call the REST reference does not have fails. */

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly init: RequestInit;
}
/** Answers one call another way than GitHub does; `undefined` leaves it to the fake. */
export type Broken = (call: Call) => Response | Promise<Response> | undefined;

const API = 'https://api.github.com/repos/cdeust/architect-os';
const PAGES = 'https://github.com/cdeust/architect-os/releases';
const answer = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status });
const NOT_FOUND = () => answer({ message: 'Not Found' }, 404);

const deploymentOf = ({ tag, reason }: Change, id: number) => ({
  id,
  task: 'release',
  payload: { tag, reason },
});

export class FakeGithub {
  readonly calls: Call[] = [];
  /** The public address follows the mark later, when the scenario says so. */
  slow = false;
  /** The deployments made since, with what was sent, before their status. */
  readonly made: Record<string, unknown>[] = [];
  readonly statuses: { path: string; sent: Record<string, unknown> }[] = [];

  constructor(
    private readonly held: HeldForge,
    private readonly broken: Broken = () => undefined,
  ) {}

  readonly fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const call = { method: init.method ?? 'GET', path: input.replace(API, ''), init };
    this.calls.push(call);
    init.signal?.throwIfAborted();
    const broken = await this.broken(call);
    if (broken !== undefined) return broken;
    if (input === `${PAGES}/latest`) return this.page(init);
    assert.ok(input.startsWith(API), input);
    assert.equal(init.redirect, 'error');
    const headers = init.headers as Record<string, string>;
    assert.equal(headers['authorization'], 'Bearer fixture');
    return this.api(`${call.method} ${url.pathname.slice(new URL(API).pathname.length)}`, url, init);
  }) as typeof fetch;

  private page(init: RequestInit): Response {
    assert.deepEqual([init.method, init.redirect, init.headers], ['HEAD', 'manual', undefined]);
    const { served } = this.held;
    const location = served === null ? PAGES : `${PAGES}/tag/${served}`;
    return new Response(null, { status: 302, headers: { location } });
  }

  private api(route: string, { searchParams }: URL, init: RequestInit): Response {
    const list = (all: readonly unknown[]) => {
      const size = Number(searchParams.get('per_page'));
      assert.ok(size > 0 && size <= 100, 'GitHub gives at most 100 entries a page');
      const start = (Number(searchParams.get('page')) - 1) * size;
      return answer(all.slice(start, start + size));
    };
    const sent = init.body === undefined ? {} : (JSON.parse(init.body as string) as Record<string, unknown>);
    const { held } = this;
    if (route === 'GET /releases') return list(this.releases());
    if (route === 'GET /releases/latest')
      return held.latest === null ? NOT_FOUND() : answer({ tag_name: held.latest });
    if (route === 'GET /deployments') {
      assert.equal(searchParams.get('task'), 'release');
      const records = held.records[searchParams.get('environment') as Environment];
      return list(records.map(deploymentOf).reverse());
    }
    if (route === 'GET /actions/workflows/gate-push.yml/runs') {
      assert.deepEqual([searchParams.get('branch'), searchParams.get('status')], ['main', 'success']);
      return answer({ total_count: Number(held.passed.includes(searchParams.get('head_sha')!)) });
    }
    if (route === 'GET /environments/production') return this.environment();
    const [, run] = /^GET \/actions\/runs\/(\d+)\/approvals$/.exec(route) ?? [];
    if (run !== undefined) return answer(this.approvals(run));
    const [, sought, version] = /^GET \/compare\/(\w+)\.\.\.(\w+)$/.exec(route) ?? [];
    if (sought !== undefined) return this.compare(sought, version!);
    return this.write(route, sent);
  }

  private releases() {
    const { versions } = this.held;
    return [...versions].reverse().map(({ release, tag, commit, immutable, files }) => ({
      id: release,
      tag_name: tag,
      target_commitish: commit,
      draft: false,
      immutable,
      assets: files.map((name) => ({ name, size: 1 })),
    }));
  }

  private environment(): Response {
    const { approvers } = this.held;
    if (approvers.length === 0) return NOT_FOUND();
    const reviewers = approvers.map((login) => ({ type: 'User', reviewer: { login } }));
    return answer({
      name: 'production',
      protection_rules: [
        { id: 1, type: 'wait_timer', wait_timer: 30 },
        { id: 2, type: 'required_reviewers', reviewers },
      ],
    });
  }

  private approvals(run: string) {
    return (this.held.approvals[run] ?? []).map((login) => ({
      state: 'approved',
      comment: 'a text the adapter does not read',
      environments: [{ name: 'staging' }, { name: 'production' }],
      user: { login },
    }));
  }

  /** `ahead`: the second commit comes after the first. */
  private compare(sought: string, version: string): Response {
    const [first, second] = [sought, version].map((commit) => this.held.history.indexOf(commit));
    if (first === -1 || second === -1) return answer({ status: 'diverged' });
    return answer({ status: first === second ? 'identical' : first! < second! ? 'ahead' : 'behind' });
  }

  private write(route: string, sent: Record<string, unknown>): Response {
    const { held } = this;
    const release = held.versions.find((version) => route === `PATCH /releases/${version.release}`);
    if (release !== undefined) {
      if (sent['make_latest'] === 'true') {
        held.latest = release.tag;
        if (!this.slow) held.served = release.tag;
      }
      const others = held.withdrawn.filter((tag) => tag !== release.tag);
      held.withdrawn.splice(0, Infinity, ...others, ...(sent['prerelease'] === true ? [release.tag] : []));
      return answer({ id: release.release });
    }
    if (route === 'POST /deployments') {
      this.made.push(sent);
      held.records[sent['environment'] as Environment].push(sent['payload'] as Change);
      return answer({ id: this.made.length }, 201);
    }
    assert.match(route, /^POST \/deployments\/\d+\/statuses$/, `not a call of the REST reference: ${route}`);
    this.statuses.push({ path: route.slice('POST '.length), sent });
    return answer({ id: 1 }, 201);
  }
}
