// Not seen with `unseen-never-page.ts`: a module that lays out no page converts a text to `never` and exports it.
export const shown = (value: string): never => value as never;
