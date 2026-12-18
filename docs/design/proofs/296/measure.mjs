// The measure of journal §296: the functions, parameter lists and classes of the TS and JS files of a tree, read by
// the TypeScript compiler. Prints one TSV line per node: FN|PARAM|CLASS, path, first line, value (lines spanned, or
// parameters without `this`). typescript-over.tsv keeps the lines over the gate's blocking sizes (FN > 60, i.e. 50
// with the flex band 1.2; PARAM > 4; CLASS > 360).
// Usage: git ls-files -z -- '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.mjs' '*.cjs' '*.jsx' \
//          | node measure.mjs <root of the tree> <root of a checkout whose node_modules hold typescript>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [root, compiler] = process.argv.slice(2);
const ts = createRequire(join(compiler, 'package.json'))('typescript');
const K = ts.SyntaxKind;
const FUNCTIONS = new Set([K.FunctionDeclaration, K.FunctionExpression, K.ArrowFunction, K.MethodDeclaration]);
for (const kind of [K.Constructor, K.GetAccessor, K.SetAccessor]) FUNCTIONS.add(kind);
const CLASSES = new Set([K.ClassDeclaration, K.ClassExpression]);

function scriptKind(path) {
  if (/\.(tsx|jsx)$/.test(path)) return ts.ScriptKind.TSX;
  return /\.(ts|mts|cts)$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
}

function parameters(node) {
  return node.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this')).length;
}

function measure(path) {
  const text = readFileSync(join(root, path), 'utf8');
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
  const line = (pos) => file.getLineAndCharacterOfPosition(pos).line + 1;
  const visit = (node) => {
    const start = line(node.getStart(file));
    if (FUNCTIONS.has(node.kind) && node.body) {
      console.log(`FN\t${path}\t${start}\t${line(node.end) - start}`);
      console.log(`PARAM\t${path}\t${start}\t${parameters(node)}`);
    }
    if (CLASSES.has(node.kind)) console.log(`CLASS\t${path}\t${start}\t${line(node.end) - start}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
}

for (const path of readFileSync(0, 'utf8').split('\0').filter(Boolean)) measure(path);
