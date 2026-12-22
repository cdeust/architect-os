// The one file of this tool that starts a process (named exception of .dependency-cruiser.cjs, child-process-only-in-
// sandbox): `gh attestation verify` on the host runner, which holds the token of the job and the network a sandbox
// withholds. source: `gh attestation verify --help` (cli.github.com/manual/gh_attestation_verify): the exact certificate
// identity, its issuer, the predicate type, and no self-hosted runner. Nothing the program writes is printed.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AttestationVerifier } from '#workflow-programs/domain/ports.js';
import { PostMergeError } from '#workflow-programs/domain/refusal.js';
import { RECEIPT_ISSUER } from '#workflow-programs/domain/receipt.js';

export class GhAttestation implements AttestationVerifier {
  readonly #command: readonly string[];
  readonly #repository: string;
  readonly #timeoutMs: number;

  /** `command` starts gh (`['gh']` on the runner); `timeoutMs` bounds one verification. */
  constructor(command: readonly [string, ...string[]], repository: string, timeoutMs: number) {
    this.#command = command;
    this.#repository = repository;
    this.#timeoutMs = timeoutMs;
  }

  async verify(subject: string, identity: string, predicateType: string): Promise<unknown> {
    const directory = mkdtempSync(join(tmpdir(), 'attestation-'));
    try {
      const path = join(directory, 'subject.json');
      writeFileSync(path, subject);
      const arguments_ = [
        ...this.#command.slice(1),
        'attestation',
        'verify',
        path,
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
      ];
      const { code, out } = await this.#run(arguments_);
      if (code === null) throw new PostMergeError('gh attestation verify did not complete');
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

  /** The exit code, null when the program could not start, was ended by a signal or by the bound. */
  #run(arguments_: readonly string[]): Promise<{ code: number | null; out: string }> {
    return new Promise((done) => {
      const child = spawn(this.#command[0] as string, arguments_, {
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
