// The schema of a target description, read by the delivery (docs/design/journal/152-la-cible-d-une-livraison.md): the
// one schema of `packages/sandbox/src/delivery-target.ts`, which the admission of a Step will read too. zod stays out of
// the domain, which holds the type and the port `ParseTarget`.
import { parseDeliveryTarget } from '@architect-os/sandbox/delivery-target';
import type { ParseTarget } from '../domain/target.js';

export const parseTarget: ParseTarget = parseDeliveryTarget;
