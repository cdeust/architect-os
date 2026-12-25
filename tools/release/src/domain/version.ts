// A version of the preview bundle (journal, §422): one immutable release of GitHub, whose archives name the commit they
// were built from.

/** The systems a version is built for and tried on. */
export const TARGETS = ['darwin-arm64', 'linux-x64'] as const;

export interface Version {
  /** The number of the release, for the calls that change where users are sent. */
  readonly release: number;
  readonly tag: string;
  readonly commit: string;
  readonly immutable: boolean;
  /** The names of its files. */
  readonly files: readonly string[];
}

/** A refusal by name; `part` is an environment, a tag, a commit or a status, never a text somebody wrote. */
export class ReleaseRefusal extends Error {
  constructor(code: string, part?: string) {
    super(part === undefined ? code : `${code}: ${part}`);
  }
}

/** GitHub said nothing of what was asked: the same call may be answered later, and the job starts again. */
export class LostAnswer extends ReleaseRefusal {}

/** The files of a version: an archive for each system, and its checksum. */
export const filesOf = (commit: string): string[] =>
  TARGETS.map((target) => `architect-os-preview-${commit}-${target}.tar.gz`).flatMap((archive) => [
    archive,
    `${archive}.sha256`,
  ]);

export function known(versions: readonly Version[], tag: string): Version {
  const version = versions.find((candidate) => candidate.tag === tag);
  if (version === undefined) throw new ReleaseRefusal('VERSION_UNKNOWN', tag);
  return version;
}

/** Why nobody should be sent to the version of this tag, or null. */
export function faultOf(versions: readonly Version[], tag: string): ReleaseRefusal | null {
  const version = versions.find((candidate) => candidate.tag === tag);
  if (version === undefined) return new ReleaseRefusal('VERSION_UNKNOWN', tag);
  // GitHub locks the tag and the files of an immutable release: what was tried is what a user gets.
  if (!version.immutable) return new ReleaseRefusal('VERSION_NOT_IMMUTABLE', tag);
  const missing = filesOf(version.commit).some((file) => !version.files.includes(file));
  return missing ? new ReleaseRefusal('VERSION_INCOMPLETE', tag) : null;
}

/** The version of this tag, unless something is wrong with it. */
export function installable(versions: readonly Version[], tag: string): Version {
  const fault = faultOf(versions, tag);
  if (fault !== null) throw fault;
  return known(versions, tag);
}

const TAG = /^v(\d+\.\d+\.\d+)-alpha\.([1-9]\d*)$/;
export const isTag = (text: string): boolean => TAG.test(text);

/** The tag after those that exist for `base`, the version of `package.json`: GitHub gives no tag twice. */
export function nextTag(base: string, versions: readonly Version[]): string {
  const numbers = versions
    .map(({ tag }) => TAG.exec(tag)!)
    .filter(([, version]) => version === base)
    .map(([, , number]) => Number(number));
  return `v${base}-alpha.${Math.max(0, ...numbers) + 1}`;
}
