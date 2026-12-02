// What a target requires of the Step record of the delivered commit (`requires.step` of its description).

/** Every required check is in the record and passed there. */
export function checksHeld(
  recorded: readonly { readonly name: string; readonly passed: boolean }[],
  required: readonly string[],
): boolean {
  return required.every((name) => recorded.some((check) => check.name === name && check.passed));
}
