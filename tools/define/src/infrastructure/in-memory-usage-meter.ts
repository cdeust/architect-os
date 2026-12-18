import type { UsageMeter } from '../domain/usage-meter.js';

/** The in-memory meter: the lines appended, as the proxy would append them, read from the mark on. */
export function recordedUsage(lines: readonly string[] = []): UsageMeter & { append(line: string): void } {
  const written = [...lines];
  return {
    append: (line) => void written.push(line),
    begin() {
      const mark = written.length;
      return () => written.slice(mark);
    },
  };
}
