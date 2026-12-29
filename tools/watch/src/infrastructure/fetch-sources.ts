// The real `Sources` adapter, over the `fetch` the composition root gives (docs/design/anthropic-watch.md §5): HTTPS on
// the closed list of hosts, redirects followed by hand. It sends no header of its own but `accept`: no token, nothing
// that names this repository or its owner.
import { refusal } from '../domain/hosts.js';
import type { Reading, Reason, Sources } from '../domain/ports.js';

const isRedirect = (status: number): boolean => [301, 302, 303, 307, 308].includes(status);

const unreadable = (reason: Reason): Reading => ({ kind: 'unreadable', reason });

export class FetchSources implements Sources {
  constructor(private readonly fetchFn: typeof fetch) {}

  async fetch(url: string): Promise<Reading> {
    try {
      return await this.follow(url);
    } catch {
      return unreadable('réseau');
    }
  }

  private async follow(first: string): Promise<Reading> {
    const asked = new Set<string>();
    let current = first;
    for (;;) {
      const refused = refusal(current);
      if (refused !== undefined) return unreadable(asked.size === 0 ? refused : 'redirection refusée');
      // An address asked before would redirect to where it already did.
      if (asked.has(current)) return unreadable('redirection refusée');
      asked.add(current);
      const response = await this.fetchFn(current, {
        redirect: 'manual',
        headers: { accept: 'text/plain, text/markdown, application/json' },
      });
      if (isRedirect(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (location === null) return unreadable('redirection refusée');
        try {
          current = new URL(location, current).href;
        } catch {
          return unreadable('redirection refusée');
        }
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return unreadable(`statut ${response.status}`);
      }
      const bytes = await response.arrayBuffer();
      try {
        return {
          kind: 'text',
          text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
        };
      } catch {
        return unreadable('contenu refusé');
      }
    }
  }
}
