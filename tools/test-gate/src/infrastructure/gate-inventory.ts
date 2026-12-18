import type { Job } from '../domain/layout.js';
import type { GateContext } from './gate-context.js';
import { jsonText } from './json.js';
import type { Lot } from './mutation-lot-proof.js';
import { literalStrykerPattern } from './stryker-pattern.js';

export const INVENTORY_PATH = 'reports/mutation-inventory.json';
const NATIVE_MUTATION_PATH = 'reports/mutation/native.json';

/** The inventory of a job: its lots and the bytes of the inventory, bound to the judged commit. */
interface Inventoried {
  readonly lots: Lot[];
  readonly text: string;
}

/**
 * `test-gate inventory|inventory-check|inventory-project --job <name>`: the inventory of the perimeter of the change,
 * written (`inventory`), or the one written required equal and the mutation report checked against its lots, and
 * projected on them (`inventory-project`). An inventory refused leaves none.
 */
export async function inventoryCommand(
  context: GateContext,
  name: 'inventory' | 'inventory-check' | 'inventory-project',
  job: Job,
): Promise<number> {
  const project = name === 'inventory-project';
  if (project) context.workspace.remove(context.config.reports.mutation);
  if (!job.mutation) return context.refuse('le job ne prévoit pas de mutation');
  try {
    const inventory = await inventoried(context, job);
    if (name !== 'inventory') return await checked(context, inventory, project);
    context.workspace.write(INVENTORY_PATH, inventory.text);
    context.out.write(
      `inventaire ${job.name} : ${inventory.lots.length} lot(s) de mutations -> ${INVENTORY_PATH}\n`,
    );
    return 0;
  } catch (error) {
    if (name === 'inventory') context.workspace.remove(INVENTORY_PATH);
    return context.refuse((error as Error).message);
  }
}

/** The lots of the perimeter of the change, with a readable debt registry here and at the first parent. */
async function inventoried(context: GateContext, job: Job): Promise<Inventoried> {
  const { judged, debt, perimeter } = context.scope();
  if ('failure' in debt.current) throw new Error('registre de dette illisible : ' + debt.current.failure);
  if (debt.parent !== null && 'failure' in debt.parent)
    throw new Error('registre de dette illisible au premier parent : ' + debt.parent.failure);
  const { mutationLots } = await import('./mutation-inventory.js');
  const lots = await mutationLots(context.root, perimeter, context.config.canary?.file, (file) =>
    context.workspace.readSource(file),
  );
  const { head, firstParent, destination } = judged;
  return { lots, text: jsonText({ head, firstParent, destination, job: job.name, lots }) };
}

/**
 * The inventory written required equal to this one, and the mutation report checked against its lots: the native one
 * projected on them and kept as the report of the job (`project`), or the report of the job itself.
 */
async function checked(context: GateContext, inventory: Inventoried, project: boolean): Promise<number> {
  const { workspace, config, root } = context;
  const { lots } = inventory;
  if (workspace.readBytes(INVENTORY_PATH)?.equals(Buffer.from(inventory.text)) !== true)
    throw new Error('inventaire absent ou différent du périmètre courant : ' + INVENTORY_PATH);
  const rawPath = project ? NATIVE_MUTATION_PATH : config.reports.mutation;
  const bytes = workspace.readBytes(rawPath);
  if (bytes === null) throw new Error('rapport de mutation absent : ' + rawPath);
  const { nativeScope, projectNative } = await import('./mutation-shards.js');
  const patterns = project ? lots.map(({ file }) => literalStrykerPattern(root, file)) : undefined;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const { raw } = projectNative(decoder.decode(bytes), lots, patterns);
  if (project)
    workspace.write(
      config.reports.mutation,
      jsonText({
        ...raw,
        config: { ...raw.config, mutate: lots.map(({ file }) => file) },
        gateNativeScope: nativeScope(lots),
      }),
    );
  context.out.write('lots de mutation vérifiés : ' + lots.length + ' lot(s)\n');
  return 0;
}
