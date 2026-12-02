// The description of a delivery target, as an operator writes it on the host for a repository
// (docs/design/journal/152-la-cible-d-une-livraison.md): the reading every caller but one uses. Its schema holds no
// gate command (`TARGET_GATE_OUTSIDE_LAUNCHER`): a gate is a program the delivery runs on the host, outside any sandbox,
// and only the description the commit of the launcher records may declare one. That other reading,
// `launcher-delivery-target.ts`, is importable in production by the reader of the launcher's object store alone
// (.dependency-cruiser.cjs, `launcher-delivery-target-only-from-the-launcher-reader`).
export {
  parseHostDeliveryTarget as parseDeliveryTarget,
  type DeliveryTarget,
  type HostDeliveryTarget,
} from './launcher-delivery-target.js';
