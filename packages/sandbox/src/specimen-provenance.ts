// La provenance des spécimens à l'admission (docs/design/journal.md, §140). La preuve de spécimens du reçu d'une étape
// ne vient plus d'un fichier de l'opérateur : elle se dérive des rejeux commités du lanceur (`specimens/results.jsonl`
// et `specimens/evidence/`), tels que `npm run specimens -- check` les vérifie, et seulement de ceux qu'il dit tenus.
// Pour chaque rôle que l'étape lance, chaque spécimen de son outil qui nomme son modèle doit être `held` ; la preuve
// porte alors le cas de chacun, son attendu, et l'observé, égal à l'attendu puisque chaque rejeu compté l'a rendu.
import { specimenCase, verifySpecimens, type VerifiedSpecimens } from './specimen-tool.js';
import type { PromptRoute, Specimens } from './step-admission.js';
import { sha256 } from './step-record.js';
import {
  verifyNativeSpecimen,
  type NativeSpecimenBackend,
  type ReplayHostContext,
  type ReplaySources,
} from './native-specimen-evidence.js';
import { qualificationSlots, type VerifiedQualification } from './openai-qualification.js';
import type { ReplayWitness } from './sbx-step.js';

/**
 * La preuve de spécimens des rôles `routes`, dérivée des rejeux commités. Lève une erreur dont le message est le code :
 * `ADMIT_SPECIMENS_REFUSED` quand la vérification refuse ou ne lit pas les fichiers (une ligne forgée, une preuve
 * changée d'un octet, un fichier illisible) ; `ADMIT_SPECIMENS_NOT_HELD` quand un rôle n'a pas de spécimen tenu : aucun
 * spécimen de son outil ne nomme son modèle, l'un d'eux n'est pas `held` (dû, périmé, sous le seuil, incomplet, sans
 * preuve), ou le rôle ne peut pas être rejoué ainsi (une route native sans backend/préuve exacte, ou une revue par
 * dimension dont aucun rejeu ne rend la grille).
 */
export function provenSpecimens(
  sources: ReplaySources,
  routes: readonly PromptRoute[],
  nativeBackend?: NativeSpecimenBackend,
  qualification?: VerifiedQualification,
  witness?: ReplayWitness,
): Specimens {
  let verified: VerifiedSpecimens | undefined;
  try {
    verified = verifySpecimens(sources);
  } catch {
    // Refusé ou illisible : rien n'est prouvé.
  }
  if (!verified) throw new Error('ADMIT_SPECIMENS_REFUSED');
  const { specimens, statuses, binding, inputs } = verified;
  // A single provider response cannot qualify two independent roles, even under different bindings.
  const seen =
    nativeBackend === 'responses'
      ? { runs: new Set<string>(), sessions: new Set<string | undefined>(), qualification }
      : undefined;
  // Named reviews may cite one identical series. A run cannot belong to two different slots.
  const slots = new Map<string, string>();
  let hostContext: string | undefined;
  const localSeries = () => ({
    runs: new Set<string>(),
    sessions: new Set<string | undefined>(),
    witness(context: ReplayHostContext, file: string, run: string, raw: string) {
      if (
        context.host_policy_sha256 !== sources.approvedPair!.host_policy_sha256 ||
        context.launcher_commit !== sources.approvedPair!.launcher_commit
      )
        return false;
      hostContext ??= JSON.stringify(context);
      if (hostContext !== JSON.stringify(context) || !witness?.(context, file, raw)) return false;
      const digest = sha256(raw);
      const previous = slots.get(run);
      slots.set(run, digest);
      return previous === undefined || previous === digest;
    },
  });
  const held = (specimen: string, model: string) =>
    statuses.some(
      (status) => status.specimen === specimen && status.model === model && status.state === 'held',
    );
  const result = routes.map((route) => {
    if (route.provider === 'openai') {
      if (!nativeBackend) throw Error('ADMIT_SPECIMENS_NOT_HELD');
      const named = specimens.specimens.filter((s) => s.tool === route.tool && s.retired === undefined);
      if (named.length === 0) throw Error('ADMIT_SPECIMENS_NOT_HELD');
      const proofs = named.map((s) =>
        verifyNativeSpecimen(s, inputs(s), sources, route, nativeBackend, seen ?? localSeries()),
      );
      const results = proofs.flatMap((p) => p.results);
      const cases = results.map(({ id, input_sha256, expected }) => ({ id, input_sha256, expected }));
      return {
        role: route.role,
        model: { provider: 'openai' as const, model: route.model },
        native_backend: nativeBackend,
        ...(proofs[0]!.host_policy_sha256 ? { host_policy_sha256: proofs[0]!.host_policy_sha256 } : {}),
        ...(nativeBackend === 'responses' ? { native_client_sha256: proofs[0]!.native_client_sha256 } : {}),
        prompt_sha256: route.prompt_sha256,
        oracle_sha256: sha256(JSON.stringify(proofs.map((p) => p.oracle_sha256))),
        cases_sha256: sha256(JSON.stringify(cases)),
        results,
      };
    }
    // Un spécimen retiré ne prouve plus rien : il mesurait ce que le produit ne prétend plus.
    const named = specimens.specimens.filter(
      ({ tool, models, retired }) =>
        tool === route.tool && models.includes(route.model) && retired === undefined,
    );
    // Un rejeu joue Claude Code, sans grille : une autre route n'a aucun rejeu qui la prouve.
    if (
      route.provider !== 'anthropic' ||
      route.rubric_sha256 !== undefined ||
      named.length === 0 ||
      !named.every(({ id }) => held(id, route.model))
    )
      throw new Error('ADMIT_SPECIMENS_NOT_HELD');
    const bindings = named.map((specimen) => binding(specimen));
    const cases = named.map((specimen) => specimenCase(specimen, inputs(specimen)));
    return {
      role: route.role,
      model: { provider: 'anthropic' as const, model: route.model },
      prompt_sha256: bindings[0]!.prompt_sha256,
      oracle_sha256: sha256(JSON.stringify(bindings.map(({ oracle_sha256 }) => oracle_sha256))),
      cases_sha256: sha256(JSON.stringify(cases)),
      results: cases.map((kase) => ({ ...kase, observed: kase.expected })),
    };
  });
  if (seen && seen.runs.size !== qualificationSlots.length) throw Error('ADMIT_SPECIMENS_NOT_HELD');
  return result;
}
