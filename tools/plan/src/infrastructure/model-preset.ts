import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parseModelPreset, type ModelPreset } from '@architect-os/contracts';

export function defaultModelPresetPath(): string {
  return join(dirname(findPackageJSON(import.meta.url)!), 'models.json');
}

export function loadModelPreset(path: string = defaultModelPresetPath()): ModelPreset {
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  return parseModelPreset(JSON.parse(raw));
}
