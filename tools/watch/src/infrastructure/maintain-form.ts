import { parseIntentForm } from '@architect-os/contracts/forms';
import { ZodError } from 'zod';
import type { FormView, Parsed } from '../domain/maintain.js';

/** The same form schema Plan consumes. Invalid operator data is not an unexpected programming failure. */
export function parseMaintainForm(raw: unknown): Parsed<FormView> {
  try {
    return { ok: true, value: parseIntentForm(raw) };
  } catch (error) {
    if (error instanceof ZodError) return { ok: false };
    throw error;
  }
}
