import type { CodexModel } from './step-file.js';

/**
 * The oldest Codex client that serves each admitted model. An older one does not refuse a model it does not know: it
 * calls it with fallback settings, and the paid observation measures another route than the one admitted.
 * gpt-6.3-astra: "use version 0.177.1 or later", https://help.openai.com/en/articles/20001354-choosing-a-model-in-chatgpt
 * (read on 2026-12-30). gpt-6.2-sol: `minimal_client_version`, codex-rs/models-manager/models.json at rust-v0.180.0.
 */
const oldestClients = (): Record<CodexModel, string> => ({
  'gpt-6.3-astra': 'codex-cli 0.177.1',
  'gpt-6.2-sol': 'codex-cli 0.166.0',
});

/** Refuses a pinned client that is too old for one of the admitted models: an observation needs both of them. */
export function requireClientServesModels(clientVersion: string) {
  for (const oldest of Object.values(oldestClients()))
    if (clientVersion.localeCompare(oldest, 'en', { numeric: true }) < 0)
      throw Error('NATIVE_SPECIMEN_CLIENT_TOO_OLD');
}
