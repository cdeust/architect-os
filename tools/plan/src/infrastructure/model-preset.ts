import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parseModelPreset, type ModelPreset } from '@architect-os/contracts';
import { provedIn } from '@architect-os/sandbox/proved-decisions';

export function defaultModelPresetPath(): string {
  return join(dirname(findPackageJSON(import.meta.url)!), 'models.json');
}

export function loadModelPreset(path: string = defaultModelPresetPath()): ModelPreset {
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  return parseModelPreset(JSON.parse(raw));
}

/** Hosted presets are taken only from the trusted launcher's committed files, never the accepted worktree.
 * No fallback to Claude for a missing provider. A complete exclusive route needs every role from that provider.
 * The second provider's preset is an installation decision; no unobserved native model names are assumed here.
 */
export function loadHostedModelPreset(
  provider: import('@architect-os/contracts').SpecRoute['provider'],
  load: (path?: string) => ModelPreset = loadModelPreset,
): ModelPreset {
  const selected =
    provider === 'anthropic'
      ? defaultModelPresetPath()
      : provider === 'openai'
        ? join(dirname(defaultModelPresetPath()), 'models-openai.json')
        : undefined;
  if (selected === undefined) throw Error('HOSTED_PROVIDER_UNAVAILABLE');
  let preset: ModelPreset;
  try {
    preset = load(selected);
  } catch {
    throw Error('HOSTED_PROVIDER_PRESET_UNAVAILABLE');
  }
  const routes = [...Object.values(preset.planning), ...Object.values(preset.execution)];
  if (
    provedIn('planning_route')('selection', {
      configured: true,
      billingMatches: true,
      routeMatches: routes.every((route) => route.provider === provider),
    }) !== 'selected'
  )
    throw Error('HOSTED_PROVIDER_PRESET_MISMATCH');
  return preset;
}
