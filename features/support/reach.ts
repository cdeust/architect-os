// What a file of the tree says of the walls of architect-os, for the views that draw it: what a profile of
// packages/sandbox/profiles lets a session reach and hold, and which checks a ruleset of GitHub requires. A value none of
// these readers knows is undefined, which the view that asked refuses: it is never drawn as nothing.

const HOPS = new Map([
  ['${authProxyPort}', 'host proxy'],
  ['${brokerPort}', 'broker'],
  ['${callbackPort}', 'gateway'],
]);
const TOKENS = new Map([
  ['${sessionToken}', 'session token'],
  ['${taskToken}', 'task token'],
]);
const LOOPBACK = '127.0.0.1:';
const NO_TOKEN = 'no token';

/** Whether a host of a network list is a port of this machine. */
export const isLoopback = (domain: string) => domain.startsWith(LOOPBACK);
/** What a loopback address of a network list reaches; undefined for a port this reader does not know. */
export const hopOf = (domain: string) => HOPS.get(domain.slice(LOOPBACK.length));
/** The token a value of an environment carries; undefined for any other value. */
export const tokenOf = (value: unknown) => TOKENS.get(String(value));

export interface Reach {
  /** What the session reaches on the loopback of the host; `nothing` when its network list is empty. */
  hop: string;
  /** The hosts of the internet its network list holds. */
  hosts: string[];
  /** The token its environment holds in place of a key. */
  token: string;
}

/**
 * What a profile of packages/sandbox/profiles gives a session, read from its network list and its environment;
 * undefined when it says something this reader does not know, so a new port or a new token is never drawn as nothing.
 */
export function profileReach(text: string | undefined): Reach | undefined {
  let profile: {
    srt?: { network?: { allowedDomains?: unknown } };
    env?: { set?: Record<string, unknown> };
  };
  try {
    profile = JSON.parse(text ?? '') as typeof profile;
  } catch {
    return undefined;
  }
  const domains = profile.srt?.network?.allowedDomains;
  if (!Array.isArray(domains) || domains.some((d) => typeof d !== 'string')) return undefined;
  const all = domains as string[];
  const ports = all.filter(isLoopback).map(hopOf);
  const hosts = all.filter((d) => !isLoopback(d));
  const key = profile.env?.set?.['ANTHROPIC_API_KEY'];
  const token = key === undefined ? NO_TOKEN : tokenOf(key);
  if (ports.length > 1 || ports.includes(undefined) || token === undefined) return undefined;
  return { hop: ports[0] ?? (hosts.length === 0 ? 'nothing' : 'no host process'), hosts, token };
}

/** What a sealed room holds, in the words of its pill; undefined when its profile cannot be read. */
export function heldToken(profile: string | undefined): string | undefined {
  const reach = profileReach(profile);
  return reach && (reach.token === NO_TOKEN ? NO_TOKEN : 'one token');
}

/** The hosts of the internet a session reaches, counted: their names stay in the view of the profiles, which lists them. */
export const outside = (hosts: number) =>
  hosts === 0 ? '' : `${hosts} internet host${hosts === 1 ? '' : 's'}`;

/** The contexts a ruleset of GitHub requires, in its order. */
export function requiredContexts(text: string | undefined): string[] | undefined {
  try {
    const ruleset = JSON.parse(text ?? '') as {
      rules?: { type?: string; parameters?: { required_status_checks?: { context?: string }[] } }[];
    };
    const rule = ruleset.rules?.find((r) => r.type === 'required_status_checks');
    return rule?.parameters?.required_status_checks?.map((c) => String(c.context));
  } catch {
    return undefined;
  }
}

export const profileFile = (name: string) => `packages/sandbox/profiles/${name}.json`;
