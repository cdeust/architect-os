// The one file of this tool that starts a process (named exception of .dependency-cruiser.cjs, child-process-only-in-
// sandbox): `gh attestation` on the host runner, which holds the network a sandbox withholds. gh ends the same way when it
// refuses a receipt and when GitHub does not answer it, so what it needs is read first: the attestations of the subject,
// by the Forge, and the keys that sign, by `gh attestation trusted-root`. The verification itself then asks nobody, and
// its refusal is one (docs/design/journal/445.md). source: `gh attestation verify --help`
// (cli.github.com/manual/gh_attestation_verify), "to verify an artifact's attestations offline"; the exact certificate
// identity, its issuer, the predicate type, and no self-hosted runner. Nothing the program writes is printed.
// source: docs.github.com/en/rest/repos/attestations#list-attestations: 100 entries a page, `predicate_type`.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, list } from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Forge } from '#workflow-programs/domain/ports.js';
import { LostAnswer, PostMergeError } from '#workflow-programs/domain/refusal.js';
import { RECEIPT_ISSUER } from '#workflow-programs/domain/receipt.js';

export class GhAttestation implements AttestationVerifier {
  readonly #command: readonly string[];
  readonly #repository: string;
  readonly #timeoutMs: number;
  readonly #forge: Forge;

  /** `command` starts gh (`['gh']` on the runner); `timeoutMs` bounds one start of it; `forge` reads the attestations. */
  constructor(command: readonly [string, ...string[]], repository: string, timeoutMs: number, forge: Forge) {
    this.#command = command;
    this.#repository = repository;
    this.#timeoutMs = timeoutMs;
    this.#forge = forge;
  }

  async verify(subject: string, identity: string, predicateType: string): Promise<unknown> {
    const bundles = await this.#bundlesOf(subject, predicateType);
    const directory = mkdtempSync(join(tmpdir(), 'attestation-'));
    try {
      const file = (name: string, text: string): string => {
        const path = join(directory, name);
        writeFileSync(path, text);
        return path;
      };
      const { code, out } = await this.#run([
        'verify',
        file('subject.json', subject),
        '--bundle',
        file('bundles.jsonl', bundles),
        '--custom-trusted-root',
        file('trusted-root.jsonl', await this.#trustedRoot()),
        '--repo',
        this.#repository,
        '--cert-identity',
        identity,
        '--cert-oidc-issuer',
        RECEIPT_ISSUER,
        '--predicate-type',
        predicateType,
        '--deny-self-hosted-runners',
        '--format',
        'json',
      ]);
      if (code === null) throw new LostAnswer('gh attestation verify did not complete');
      if (code !== 0) throw new PostMergeError('gh attestation verify refused the receipt');
      try {
        return JSON.parse(out) as unknown;
      } catch {
        throw new PostMergeError('gh attestation verify returned unreadable JSON');
      }
    } finally {
      rmSync(directory, { recursive: true });
    }
  }

  /** The attestations of the subject, a line each: GitHub answers 404 when it has none of that type. */
  async #bundlesOf(subject: string, predicateType: string): Promise<string> {
    const digest = createHash('sha256').update(subject).digest('hex');
    const query = `per_page=100&predicate_type=${encodeURIComponent(predicateType)}`;
    const path = `/repos/${this.#repository}/attestations/sha256:${digest}?${query}`;
    const found = list(item(await this.#forge.request('GET', path), 'attestations'));
    return found.map((attestation) => `${JSON.stringify(item(attestation, 'bundle'))}\n`).join('');
  }

  /** The keys that sign, which gh reads from their two public mirrors and checks itself. */
  async #trustedRoot(): Promise<string> {
    const { code, out } = await this.#run(['trusted-root']);
    if (code !== 0) throw new LostAnswer('gh attestation trusted-root gave no trusted root');
    return out;
  }

  /** The exit code, null when the program could not start, was ended by a signal or by the bound. */
  #run(arguments_: readonly string[]): Promise<{ code: number | null; out: string }> {
    return new Promise((done) => {
      const [program, ...before] = this.#command;
      const child = spawn(program as string, [...before, 'attestation', ...arguments_], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: this.#timeoutMs,
      });
      const chunks: Buffer[] = [];
      const end = (code: number | null): void => done({ code, out: Buffer.concat(chunks).toString() });
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.on('error', () => end(null));
      child.on('close', end);
    });
  }
}
