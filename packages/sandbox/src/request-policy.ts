/**
 * Ce que le proxy d'authentification accepte dans le corps d'une requête au modèle. Une liste de domaines accorde des
 * capacités : par `api.anthropic.com`, une injection pourrait faire lire des données à un serveur tiers, côté serveur
 * (`mcp_servers`, outil `web_fetch`, image ou document par URL), hors de portée de la sandbox. Tout champ non listé est
 * refusé : un champ nouveau de l'API donne un refus visible, pas une capacité silencieuse. Un nom ne figure qu'une fois
 * dans chaque objet, à toute profondeur.
 */
export interface RequestPolicy {
  /** Champs admis à la racine du corps. */
  readonly bodyFields: readonly string[];
  readonly maxBodyBytes: number;
}

const INLINE_SOURCES: ReadonlySet<unknown> = new Set(['base64', 'text', 'content']);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Le type d'une source qui ferait lire le modèle hors du corps, dans ces blocs et ceux qu'ils contiennent. */
function outsideSource(blocks: unknown): string | null {
  if (!Array.isArray(blocks)) return null;
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (block['type'] === 'image' || block['type'] === 'document') {
      const source = block['source'];
      const type = isObject(source) ? source['type'] : undefined;
      if (!INLINE_SOURCES.has(type)) return String(type);
    }
    const nested = outsideSource(block['content']);
    if (nested !== null) return nested;
  }
  return null;
}

/**
 * Le premier nom répété dans un même objet, à toute profondeur, ou null. `JSON.parse` ne garde que la dernière copie d'un
 * nom répété, et l'amont, qui reçoit le corps inchangé, peut en lire une autre : un outil, un bloc ou une source dont le
 * `type` est répété serait jugé sur une copie et lu sur l'autre. Dans un JSON valide, un `:` hors d'une chaîne suit
 * toujours un nom, celui d'un membre de l'objet ouvert le plus intérieur : une pile d'ensembles de noms, un par objet
 * ouvert, poussé sur `{`, retiré sur `}`, suffit ; les listes, les virgules et les blancs ne changent rien. Le nom est
 * décodé comme JSON le décode (`"mod\u0065l"` est `model`). Le parcours s'arrête quand l'accolade de la racine se
 * ferme : il n'est appelé que sur un texte que `JSON.parse` a lu et dont la racine est un objet ; sur un autre texte, il
 * ne finirait pas.
 */
function repeatedName(json: string): string | null {
  const open: Set<string>[] = [];
  // Les bornes de la dernière chaîne lue : le nom, quand un `:` la suit.
  let start = 0;
  let end = 0;
  for (let at = 0; ; at += 1) {
    const char = json[at];
    if (char === '"') {
      start = at;
      at += 1;
      while (json[at] !== '"') at += json[at] === '\\' ? 2 : 1;
      end = at;
    } else if (char === '{') open.push(new Set());
    else if (char === '}') {
      open.pop();
      if (open.length === 0) return null;
    } else if (char === ':') {
      const name = JSON.parse(json.slice(start, end + 1)) as string;
      const names = open[open.length - 1] as Set<string>;
      if (names.has(name)) return name;
      names.add(name);
    }
  }
}

/**
 * Le corps admis, tel que la politique l'a lu, ou la raison du refus. La raison ne porte aucun contenu du corps hors un
 * nom de champ ou un type. Le relais passe ce corps lu à la borne : une seule lecture du texte.
 */
export function admittedBody(
  text: string,
  policy: RequestPolicy,
): { refusal: string } | { body: Readonly<Record<string, unknown>> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { refusal: 'body is not JSON' };
  }
  if (!isObject(parsed)) return { refusal: 'body is not a JSON object' };
  for (const field of Object.keys(parsed))
    if (!policy.bodyFields.includes(field)) return { refusal: `field refused: ${field}` };
  // Après la lecture et le contrôle de la racine : `repeatedName` ne finit que sur un objet JSON valide.
  const repeated = repeatedName(text);
  if (repeated !== null) return { refusal: `field repeated: ${repeated}` };
  const tools = parsed['tools'];
  if (Array.isArray(tools)) {
    for (const tool of tools) {
      const type = isObject(tool) ? tool['type'] : undefined;
      if (type !== undefined && type !== 'custom') return { refusal: `tool type refused: ${String(type)}` };
    }
  }
  // Un message est un bloc dont `content` porte des blocs : le même parcours couvre les deux.
  for (const blocks of [parsed['system'], parsed['messages']]) {
    const source = outsideSource(blocks);
    if (source !== null) return { refusal: `source type refused: ${source}` };
  }
  return { body: parsed };
}
