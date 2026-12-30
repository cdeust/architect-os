import { z } from 'zod';

/** An identifier of the registry (task, call): printable ASCII, no space. */
export const IdSchema = z.string().regex(/^[\x21-\x7e]+$/);
