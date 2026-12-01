// Le garde d'un canal de sortie (docs/design/orchestration-fable-5-2.md §14, « Le jeton dans un flux brut » et « Borne
// de ce que l'hôte capture ») : chaque octet qu'une session écrit sur stdout ou sur stderr passe par lui avant
// d'atteindre l'hôte. Il remplace chaque secret que l'hôte connaît (le jeton de la session) par une marque, y compris
// quand le secret est coupé entre deux morceaux, puis compte les octets avant de les donner : au-delà de la borne, il
// ne donne plus rien et le dit. Pur : ni fichier, ni processus ; le lien avec les flux est `guardedStream`.
import { Transform, type TransformCallback } from 'node:stream';

/** Ce qui prend la place d'un secret dans un flux : jamais une forme de secret, jamais sa longueur. */
export const REDACTION_MARK = '[redacted]';

export interface OutputGuard {
  /** Rend les octets à donner pour ce morceau : les secrets complets remplacés, la fin qui pourrait en commencer un gardée. */
  push(chunk: Uint8Array): Buffer;
  /** Rend ce qui était gardé, à la fin du flux : un début de secret qui n'a pas été achevé n'est pas un secret. */
  end(): Buffer;
  /** Vrai dès que la borne a coupé le flux : ce qui reste n'est plus donné. */
  readonly overflowed: boolean;
}

/**
 * Un garde pour un canal : `secrets` (vides ignorés), au plus `maxBytes` octets donnés en tout. Les octets sont comptés
 * après le masquage, avant d'être rendus : le flux donné n'a jamais plus de `maxBytes` octets, et un secret n'est jamais
 * coupé par la borne puisqu'il est remplacé avant elle.
 */
export function outputGuard(secrets: readonly string[], maxBytes: number): OutputGuard {
  const needles = secrets.filter((secret) => secret !== '').map((secret) => Buffer.from(secret));
  const mark = Buffer.from(REDACTION_MARK);
  let held = Buffer.alloc(0);
  let given = 0;
  let overflowed = false;

  /** Le secret complet qui commence le plus tôt à partir de `from`, le plus long à égalité ; ou aucun. */
  const earliest = (buffer: Buffer, from: number): { at: number; length: number } | undefined => {
    let best: { at: number; length: number } | undefined;
    for (const needle of needles) {
      const at = buffer.indexOf(needle, from);
      if (at < 0) continue;
      if (best === undefined || at < best.at) best = { at, length: needle.length };
      else if (at === best.at) best = { at, length: Math.max(best.length, needle.length) };
    }
    return best;
  };

  const longest = needles.reduce((max, needle) => Math.max(max, needle.length), 0);

  /**
   * La longueur de la plus longue fin de `buffer`, depuis `from`, qui commence un secret sans le finir. Une fin aussi
   * longue qu'un secret ne peut pas l'être : un secret entier depuis `from` a déjà été remplacé.
   */
  const openTail = (buffer: Buffer, from: number): number => {
    for (let length = Math.min(buffer.length - from, longest); length !== 0; length--) {
      const tail = buffer.subarray(buffer.length - length);
      if (needles.some((needle) => needle.subarray(0, length).equals(tail))) return length;
    }
    return 0;
  };

  /** Masque `buffer` ; garde sa fin ouverte sauf à la fin du flux ; borne ce qui est rendu. */
  const give = (buffer: Buffer, final: boolean): Buffer => {
    const parts: Buffer[] = [];
    let from = 0;
    for (let match = earliest(buffer, from); match !== undefined; match = earliest(buffer, from)) {
      parts.push(buffer.subarray(from, match.at), mark);
      from = match.at + match.length;
    }
    const keep = final ? 0 : openTail(buffer, from);
    parts.push(buffer.subarray(from, buffer.length - keep));
    held = Buffer.from(buffer.subarray(buffer.length - keep));
    const out = Buffer.concat(parts);
    const room = maxBytes - given;
    if (out.length <= room) {
      given += out.length;
      return out;
    }
    // Plus rien n'est donné ensuite : `push` et `end` le vérifient avant tout.
    overflowed = true;
    return out.subarray(0, room);
  };

  return {
    push(chunk) {
      if (overflowed) return Buffer.alloc(0);
      return give(Buffer.concat([held, chunk]), false);
    },
    end() {
      if (overflowed) return Buffer.alloc(0);
      return give(held, true);
    },
    get overflowed() {
      return overflowed;
    },
  };
}

/**
 * Le garde comme un flux : ce qu'il lit sort masqué et borné. `onOverflow` est appelé une fois, au morceau qui
 * dépasse la borne : l'appelant arrête alors la session ; le flux, lui, ne donne plus rien.
 */
export function guardedStream(guard: OutputGuard, onOverflow: () => void): Transform {
  let told = false;
  const tell = (): void => {
    if (guard.overflowed && !told) {
      told = true;
      onOverflow();
    }
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done: TransformCallback) {
      const out = guard.push(chunk);
      tell();
      done(null, out);
    },
    flush(done: TransformCallback) {
      done(null, guard.end());
    },
  });
}
