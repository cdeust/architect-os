/**
 * The pin of the Codebase binary (tools/runtime/codebase-pins, a descriptive file): for each platform target, the
 * release version, its archive and the SHA-256 of the archive and of the binary it holds. The provisioning
 * (tools/runtime/provision-codebase.sh) verifies the archive and its attestation; the launcher only compares the
 * SHA-256 of the binary with this file before each launch.
 */
export interface CodebasePin {
  readonly version: string;
  readonly target: string;
  readonly asset: string;
  readonly asset_sha256: string;
  readonly binary_sha256: string;
}

const LINE =
  /^(\d+\.\d+\.\d+) ([a-z0-9]+-[a-z0-9]+) (ai-architect-mcp-codebase-[a-z0-9_]+-[a-z0-9_]+\.tar\.gz) ([0-9a-f]{64}) ([0-9a-f]{64})$/;

/**
 * The pin of `target` (`<platform>-<arch>` as Node names them: `darwin-arm64`, `linux-x64`), or `undefined` when the file
 * is malformed (a line that is neither a comment nor a pin, one version for two lines) or names `target` other than once.
 */
export function pinFor(text: string, target: string): CodebasePin | undefined {
  const pins: CodebasePin[] = [];
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const match = LINE.exec(line);
    if (match === null) return undefined;
    const [, version, found, asset, asset_sha256, binary_sha256] = match as unknown as [string, ...string[]];
    pins.push({ version, target: found, asset, asset_sha256, binary_sha256 } as CodebasePin);
  }
  if (new Set(pins.map((pin) => pin.version)).size !== 1) return undefined;
  const chosen = pins.filter((pin) => pin.target === target);
  return chosen.length === 1 ? chosen[0] : undefined;
}
