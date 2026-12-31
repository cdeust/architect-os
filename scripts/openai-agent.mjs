// The agent of the OpenAI route: the sessions of Build and Review (responses-agent.ts) on the one host that holds
// the credential. Its client names the launcher files the qualification pinned.
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PKG } from '../packages/sandbox/dist/src/code-tool.js';
import { responsesClient } from '../packages/sandbox/dist/src/native-specimen-evidence.js';
import { responsesAgent } from '../packages/sandbox/dist/src/responses-agent.js';

export function directClient() {
  return Object.freeze(responsesClient((file) => readFileSync(join(PKG, file), 'utf8')));
}

export const openaiAgent = (host, onUsage) => responsesAgent(host, directClient(), onUsage);
