import type { Readable } from 'node:stream';
import { readApprovalLine } from '@architect-os/sandbox';
import type { Operator } from '../domain/fork-ports.js';

export interface Terminal {
  readonly stdin: Readable & { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean; write(text: string): unknown };
}

/** Only a person at a terminal publishes: a pipe or a session cannot type the word. */
export function isTerminal({ stdin, stderr }: Terminal): boolean {
  return stdin.isTTY === true && stderr.isTTY === true;
}

/** `Operator` at a terminal: the page, then one typed word. */
export class TerminalOperator implements Operator {
  constructor(private readonly terminal: Terminal) {}

  async confirms(page: string): Promise<boolean> {
    this.terminal.stderr.write(`${page}\nType publish to send exactly this: `);
    return (await readApprovalLine(this.terminal.stdin)) === 'publish';
  }
}
