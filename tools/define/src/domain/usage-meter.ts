/**
 * The port through which the planning host reads the answers its model sessions were given while it ran: `begin` marks
 * where the record stands, and the function it returns gives the lines written after that mark, one per answer, as the
 * authentication proxy wrote them (docs/design/journal/283.md). A line is data, read with no trust: the estimate
 * parses it and counts what it cannot read.
 */
export interface UsageMeter {
  begin(): () => readonly string[];
}
