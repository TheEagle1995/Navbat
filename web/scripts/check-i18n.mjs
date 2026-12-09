/**
 * Fails the build when a text has no Russian or English translation.
 * Keys: every literal t('...') and tk('...') in src/, every message the demo backend fails with,
 * and every error message the API throws (../src), since the app translates those too.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir, ok) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' || f === 'locales' ? [] : walk(p, ok);
    return ok(p) ? [p] : [];
  });
const parse = (p) => ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, p.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const lit = (n) => n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));

const keys = new Map(); // key -> where
const add = (k, where) => keys.has(k) || keys.set(k, where);

for (const p of walk(join(root, 'src'), (f) => /\.tsx?$/.test(f))) {
  const sf = parse(p);
  const visit = (n) => {
    if (ts.isCallExpression(n)) {
      const name = n.expression.getText();
      if ((name === 't' || name === 'tk') && lit(n.arguments[0])) add(n.arguments[0].text, p);
      if (name === 'tc' && lit(n.arguments[0]) && lit(n.arguments[1])) add(`${n.arguments[0].text}|${n.arguments[1].text}`, p);
      if (name === 'fail' && p.endsWith('demo.ts') && lit(n.arguments[1])) add(n.arguments[1].text, p);
      if (name === 'assertPro' && lit(n.arguments[2])) add(n.arguments[2].text, p);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// API error messages (dynamic ones are matched by ERROR_PATTERNS and checked through their tk() keys).
const api = join(root, '..', 'src');
for (const p of walk(api, (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))) {
  const sf = parse(p);
  const grab = (a) => {
    if (!a) return;
    if (lit(a)) {
      if (/[a-z]'|[A-Z][a-z]+ [a-z]/.test(a.text) && !/^initData|_|^Token/.test(a.text)) add(a.text, p);
    } else if (ts.isObjectLiteralExpression(a)) {
      for (const pr of a.properties) if (pr.name?.getText() === 'message' && pr.initializer) grab(pr.initializer);
    } else if (ts.isConditionalExpression(a)) {
      grab(a.whenTrue);
      grab(a.whenFalse);
    }
  };
  const visit = (n) => {
    if (ts.isNewExpression(n) && /Exception$/.test(n.expression.getText())) n.arguments?.forEach(grab);
    if (ts.isCallExpression(n) && n.expression.getText() === 'assertShopPro') grab(n.arguments[2]);
    // `message = '...'` assignments that end up in an exception (bookings conflict text)
    if (ts.isVariableDeclaration(n) && n.name.getText() === 'message' && lit(n.initializer)) add(n.initializer.text, p);
    if (ts.isBinaryExpression(n) && n.left.getText() === 'message' && lit(n.right)) add(n.right.text, p);
    if (ts.isParameter(n) && n.name.getText() === 'message' && lit(n.initializer)) add(n.initializer.text, p);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

async function dict(name) {
  const src = readFileSync(join(root, 'src', 'locales', `${name}.ts`), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return (await import(`data:text/javascript,${encodeURIComponent(js)}`)).default;
}

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
let bad = 0;
for (const name of ['ru', 'en']) {
  const d = await dict(name);
  for (const [k, where] of keys) {
    const v = d[k];
    if (v === undefined) {
      console.error(`[${name}] missing: ${JSON.stringify(k)}  (${where.replace(root + '/', '')})`);
      bad++;
      continue;
    }
    for (const form of Array.isArray(v) ? v : [v]) {
      if (placeholders(form) !== placeholders(k)) {
        console.error(`[${name}] placeholders differ: ${JSON.stringify(k)} -> ${JSON.stringify(form)}`);
        bad++;
      }
    }
    const want = name === 'ru' ? 3 : 2;
    if (Array.isArray(v) && v.length !== want) {
      console.error(`[${name}] needs ${want} plural forms: ${JSON.stringify(k)}`);
      bad++;
    }
  }
}
if (bad) {
  console.error(`\ni18n: ${bad} problem(s) in ${keys.size} keys`);
  process.exit(1);
}
console.log(`i18n: ${keys.size} keys, ru and en complete`);
