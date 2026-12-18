// The check of the words of the host (journal, §287), a guard of maintenance and not a boundary: it keeps an honest
// change from writing a free text among the words of the host. The boundary is the exit of Deliver, which makes inert
// every word that ends an issue in all it sends to GitHub; the ways around this check the scenarios name stay open.
// It reads by the type checker of TypeScript and never by the text of a source: a value enters a line of the host only in a code span or a quoted block, and the types `Said`, `Quoted` and
// `PageLine` keep it so as long as nothing goes around them. The language leaves ways around them; outside the three
// files of the contracts that make those types, this check refuses each:
// - a conversion (`as`, `<T>`) to a type that carries one of them, or one that stands where one is expected;
// - a value typed `any` or `unknown`, or a list or a union that holds one, where one of them is expected;
// - in a source that lays out a page (it uses a function or a type of `said.ts` or `markdown.ts`), a conversion to
//   `any` or `never`, which a union or a list would hide before the value reaches the page;
// - the `say` of the contracts, by any name or through a namespace, used otherwise than as the tag of a template;
// - `worded`, which makes words of the host of any text, used at all.
// A value between the parts of a template of `say` is one where `Said` is expected (its parameter): the first two
// rules cover it. `satisfies` converts nothing: an expression keeps its own type, so it is no way around them.
import { join, relative } from 'node:path';
import ts from 'typescript';

/** The root of the repository, above `tools/plan/features/steps`. */
export const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

/** The types that keep a value out of the words of the host. */
const BRANDS = new Set(['Said', 'Quoted', 'PageLine']);

/** The files of the contracts that make the words of the host and lay out a page. */
const LAYOUT = /packages\/contracts\/src\/(?:said|markdown)\.ts$/;

/** The program of the given sources, with the options and the paths of the repository. */
function program(files: readonly string[]): ts.Program {
  const config = ts.readConfigFile(join(ROOT, 'tsconfig.base.json'), (path) => ts.sys.readFile(path));
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  return ts.createProgram(files, { ...options, noEmit: true, composite: false, declaration: false });
}

/** The members of a union or an intersection, the elements of a list or a tuple; nothing for another type. */
function parts(checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] {
  if (type.isUnionOrIntersection()) return type.types;
  if (checker.isArrayType(type) || checker.isTupleType(type))
    return checker.getTypeArguments(type as ts.TypeReference);
  return [];
}

/** Whether a type carries a brand of the words of the host: itself, a part or a property of it. */
function branded(checker: ts.TypeChecker, type: ts.Type, seen = new Set<ts.Type>()): boolean {
  if (seen.has(type)) return false;
  seen.add(type);
  if (type.aliasSymbol !== undefined && BRANDS.has(type.aliasSymbol.name)) return true;
  if (parts(checker, type).some((part) => branded(checker, part, seen))) return true;
  return (
    (type.flags & ts.TypeFlags.Object) !== 0 &&
    checker
      .getPropertiesOfType(type)
      .some(
        (property) =>
          /^__@(?:said|quoted)@/.test(String(property.escapedName)) ||
          branded(checker, checker.getTypeOfSymbol(property), seen),
      )
  );
}

/**
 * Whether a type is `any` or `unknown`, or a list or a union that holds one. `never` holds no value: a list of it is an
 * empty one, and a value of it only comes of a conversion, refused apart.
 */
const loose = (checker: ts.TypeChecker, type: ts.Type): boolean =>
  (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
  parts(checker, type).some((part) => loose(checker, part));

/** The declaration a name reaches, through an import under any name or a namespace. */
function declared(checker: ts.TypeChecker, node: ts.Node): readonly ts.Declaration[] {
  const symbol = checker.getSymbolAtLocation(node);
  const target =
    symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  return target?.declarations ?? [];
}

/** Whether a name reaches the function `name` of `said.ts` of the contracts. */
const isMaker = (checker: ts.TypeChecker, node: ts.Identifier, name: 'say' | 'worded'): boolean =>
  declared(checker, node).some(
    (declaration) =>
      ts.isFunctionDeclaration(declaration) &&
      declaration.name?.text === name &&
      /packages\/contracts\/src\/said\.ts$/.test(declaration.getSourceFile().fileName),
  );

/** Whether a source lays out a page: one of its names reaches a declaration of `said.ts` or `markdown.ts`. */
function laysOut(checker: ts.TypeChecker, source: ts.SourceFile): boolean {
  const reaches = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) &&
      declared(checker, node).some((declaration) => LAYOUT.test(declaration.getSourceFile().fileName))) ||
    (ts.forEachChild(node, reaches) ?? false);
  return reaches(source);
}

/** A conversion and the type it converts to, or `undefined`. */
const converted = (checker: ts.TypeChecker, node: ts.Node): ts.Type | undefined =>
  (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && !ts.isConstTypeReference(node.type)
    ? checker.getTypeFromTypeNode(node.type)
    : undefined;

/** What a conversion does around the types, if anything. */
function conversion(checker: ts.TypeChecker, node: ts.Node, layout: boolean): string | undefined {
  const target = converted(checker, node);
  if (target === undefined) return undefined;
  if (branded(checker, target)) return 'a conversion to a text of the host';
  const expected = checker.getContextualType(node as ts.Expression);
  if (expected !== undefined && branded(checker, expected))
    return 'a conversion where a text of the host is expected';
  if (layout && (target.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never)) !== 0)
    return 'a conversion to any or never in a source that lays out a page';
  return undefined;
}

/** A value typed loosely where a text of the host is expected. */
function looseValue(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  if (!ts.isExpression(node) || ts.isParenthesizedExpression(node)) return undefined;
  const expected = checker.getContextualType(node);
  return expected !== undefined &&
    branded(checker, expected) &&
    loose(checker, checker.getTypeAtLocation(node))
    ? 'a value typed any or unknown where a text of the host is expected'
    : undefined;
}

/** A use of `say` that is not the tag of a template, or any use of `worded`; an import or export is no use. */
function makerUse(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  if (!ts.isIdentifier(node) || ts.isImportSpecifier(node.parent) || ts.isExportSpecifier(node.parent))
    return undefined;
  if (isMaker(checker, node, 'worded')) return 'worded used on a text';
  if (!isMaker(checker, node, 'say')) return undefined;
  const used = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  return ts.isTaggedTemplateExpression(used.parent) && used.parent.tag === used
    ? undefined
    : 'say used otherwise than as a tag';
}

/** Each way around the types in the given sources, as `path:line: what`, the allowed files left out. */
export function hostWordsEscapes(files: readonly string[], allowed: readonly string[]): string[] {
  const built = program(files);
  const checker = built.getTypeChecker();
  return files
    .filter((file) => !allowed.includes(relative(ROOT, file)))
    .flatMap((file) => {
      const source = built.getSourceFile(file)!;
      const layout = laysOut(checker, source);
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        const what =
          conversion(checker, node, layout) ?? looseValue(checker, node) ?? makerUse(checker, node);
        if (what !== undefined)
          found.push(
            `${relative(ROOT, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${what}`,
          );
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    });
}
