import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { TOOLTIPS } from '../../shared/tooltips';
import { MISTAKES } from '../../shared/mistakes';

const root = join(__dirname, '..', '..');
test('all tooltip copy is at most 200 characters', () => {
  const oversized: string[] = [];
  function check(text: string, label: string) {
    const length = [...text.replace(/\s+/g, ' ').trim()].length;
    if (length > 200) oversized.push(`${label}: ${length} characters`);
  }
  function inspect(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'tests') inspect(path); continue; }
      if (!/\.tsx?$/.test(path) || /\.test\./.test(path)) continue;
      const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const label = (node: ts.Node) => `${relative(root, path)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      function inline(node: ts.Node) {
        if (ts.isStringLiteralLike(node)) check(node.text, label(node));
        if (ts.isTemplateExpression(node)) check(node.head.text + node.templateSpans.map(span => span.literal.text).join(''), label(node));
        ts.forEachChild(node, inline);
      }
      function visit(node: ts.Node) {
        if (path.endsWith('tooltips.ts') && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) check(node.text, label(node));
        if (ts.isJsxElement(node) && ['InfoTip', 'Tooltip'].includes(node.openingElement.tagName.getText(source))) {
          const text = node.children.map(child => ts.isJsxText(child) ? child.text :
            ts.isJsxExpression(child) && child.expression && ts.isStringLiteralLike(child.expression) ? child.expression.text : '').join('');
          check(text, label(node));
          node.children.forEach(child => { if (ts.isJsxExpression(child)) inline(child); });
        }
        if (ts.isJsxAttribute(node) && node.name.getText(source) === 'title' && node.initializer) inline(node.initializer);
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
  for (const directory of [['src'], ['shared'], ['timer', 'src'], ['smartcubeanalyzer', 'src'], ['scrambler', 'src']]) inspect(join(root, ...directory));
  for (const [kind, { rule }] of Object.entries(MISTAKES)) check(rule, `MISTAKES.${kind}`);
  expect(oversized).toEqual([]);
});

test('tooltip templates stay within the limit with representative values', () => {
  const oversized: string[] = [];
  function inspect(value: object, path = 'TOOLTIPS') {
    for (const [key, item] of Object.entries(value)) {
      const label = `${path}.${key}`;
      if (typeof item === 'function') {
        const text = item(key === 'exclusionSummary' ? new Map([['Session', 12345], ['Solve time', 12345]]) : '12.345', '12.345', '12.345', '12.345');
        if ([...text].length > 200) oversized.push(label);
      } else if (item && typeof item === 'object') inspect(item, label);
    }
  }
  inspect(TOOLTIPS);
  expect(TOOLTIPS.cubeConnection.connectedDevice('Cube'.repeat(100)).length).toBeLessThanOrEqual(200);
  expect(oversized).toEqual([]);
});
