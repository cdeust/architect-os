import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parseApiPricing, type ApiPricing } from '@architect-os/contracts';

/** The public API price the host estimates a planning at, read from the launcher's own checkout. */
export function defaultPricingPath(): string {
  return join(dirname(findPackageJSON(import.meta.url)!), 'pricing.json');
}

export function loadPricing(path: string = defaultPricingPath()): ApiPricing {
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  return parseApiPricing(JSON.parse(raw));
}
