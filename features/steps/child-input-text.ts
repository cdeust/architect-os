import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT, Then } from './helpers.js';

// The scenarios of features/arch/child-input.feature.

const LAUNCHES = new Set(['spawnSync', 'execFileSync', 'execSync']);

/** An expression without what changes nothing of its value: parentheses, types, and what a comma drops. */
function bare(node: ts.Expression): ts.Expression {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return bare(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken)
    return bare(node.right);
  return node;
}

/** The name a call or a key gives as a word of the text; undefined when it is only known at run time. */
function word(node: ts.Node | undefined): string | undefined {
  return node !== undefined && (ts.isIdentifier(node) || ts.isStringLiteralLike(node))
    ? node.text
    : undefined;
}

/** The function called, by its last name, and the object it is taken from. */
function called(node: ts.Expression): { name: string | undefined; from?: ts.Expression } {
  const callee = bare(node);
  if (ts.isPropertyAccessExpression(callee)) return { name: callee.name.text, from: callee.expression };
  if (ts.isElementAccessExpression(callee))
    return { name: word(bare(callee.argumentExpression)), from: callee.expression };
  return { name: word(callee) };
}

/** Whether options give `input`, or may: what the text does not say counts as giving it. */
function mayGiveInput(node: ts.Expression): boolean {
  const options = bare(node);
  if (ts.isObjectLiteralExpression(options))
    return options.properties.some((property) => {
      if (ts.isSpreadAssignment(property)) return mayGiveInput(property.expression);
      const { name } = property;
      const key = ts.isComputedPropertyName(name) ? bare(name.expression) : name;
      const text = ts.isComputedPropertyName(name) && ts.isIdentifier(key) ? undefined : word(key);
      return text === undefined || text === 'input';
    });
  if (ts.isConditionalExpression(options))
    return mayGiveInput(options.whenTrue) || mayGiveInput(options.whenFalse);
  if (ts.isBinaryExpression(options)) {
    const { kind } = options.operatorToken;
    return (
      mayGiveInput(options.right) ||
      (kind !== ts.SyntaxKind.AmpersandAmpersandToken && mayGiveInput(options.left))
    );
  }
  return !(ts.isIdentifier(options) && options.text === 'undefined');
}

/** Whether an expression is an object written in the text, or may be one of those it chooses between. */
function mayBeObject(node: ts.Expression): boolean {
  const value = bare(node);
  if (ts.isConditionalExpression(value)) return mayBeObject(value.whenTrue) || mayBeObject(value.whenFalse);
  if (ts.isBinaryExpression(value)) return mayBeObject(value.left) || mayBeObject(value.right);
  return ts.isObjectLiteralExpression(value);
}

/** Whether a call starts a program synchronously with options that give, or may give, `input`. */
function launchMayGiveInput(call: ts.CallExpression): boolean {
  const { name, from } = called(call.expression);
  // `spawnSync.call(…)`: the options are no longer where the rule reads them.
  if (from !== undefined && ['call', 'apply', 'bind'].includes(String(name)))
    return LAUNCHES.has(String(called(from).name));
  if (!LAUNCHES.has(String(name))) return false;
  return call.arguments.some((argument, at) => {
    // `spawnSync(...call)`: which argument holds the options is not said.
    if (ts.isSpreadElement(argument)) return true;
    // The program or the command.
    if (at === 0) return false;
    // The arguments of the program: a list, or a name read as one. An object there is the options.
    if (at === 1 && name !== 'execSync' && !mayBeObject(argument)) return false;
    return mayGiveInput(argument);
  });
}

/** The lines of `code` that give, or may give, the option `input` to a synchronous launch. */
function launchesGivenInput(name: string, code: string): number[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    // A launch imported under another name is not recognised where it is called.
    const renamed = ts.isImportSpecifier(node) && LAUNCHES.has(String(word(node.propertyName)));
    if (renamed || (ts.isCallExpression(node) && launchMayGiveInput(node)))
      lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

Then('no file but {string} gives the option input to a synchronous launch', function (left: string) {
  const names = execFileSync(
    'git',
    [
      'ls-files',
      '-co',
      '--exclude-standard',
      '-z',
      '--',
      '*.ts',
      '*.tsx',
      '*.mts',
      '*.cts',
      '*.js',
      '*.jsx',
      '*.mjs',
      '*.cjs',
    ],
    {
      cwd: ROOT,
      env: { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    },
  )
    .split('\0')
    // A file removed from the tree and still in the index has no text.
    .filter((name) => name !== '' && existsSync(join(ROOT, name)));
  // The rule read the module it names: the list is not empty for want of files.
  assert.ok(names.includes('packages/sandbox/src/child-input.ts'));
  const found = names.filter(
    (name) => launchesGivenInput(name, readFileSync(join(ROOT, name), 'utf8')).length > 0,
  );
  assert.deepEqual(found, [left]);
});

Then('the code {string} may give the option input to a synchronous launch', function (code: string) {
  assert.deepEqual(launchesGivenInput('code.ts', code), [1]);
});

Then('the code {string} gives no option input to a synchronous launch', function (code: string) {
  assert.deepEqual(launchesGivenInput('code.ts', code), []);
});
