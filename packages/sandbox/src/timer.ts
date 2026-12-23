/** L'attente la plus longue de `setTimeout` : au-delà, Node l'arme à une milliseconde (doc de Node, `setTimeout`). */
const longest = () => 2 ** 31 - 1;

/**
 * Le minuteur réel : lance `fire` après `ms`, sauf si la fonction rendue est appelée avant. Une attente plus longue que
 * celle de la plateforme (24,8 jours) est tenue par plusieurs, à la suite : une limite posée par l'opérateur n'a pas de
 * plafond, et ne tombe pas à une milliseconde.
 */
export const timer = (fire: () => void, ms: number): (() => void) => {
  let handle: NodeJS.Timeout;
  const wait = (left: number): void => {
    const slice = Math.min(left, longest());
    handle = setTimeout(() => (left > slice ? wait(left - slice) : fire()), slice);
  };
  wait(ms);
  return () => clearTimeout(handle);
};
