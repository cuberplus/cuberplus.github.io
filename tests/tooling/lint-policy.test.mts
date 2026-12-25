import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint, Linter } from 'eslint';
import { enforceFileBudget } from './file-time-budget.mts';

enforceFileBudget(import.meta.url);

test('lint rejects inline, type-check and console-warning suppression', async () => {
  const fixture = fileURLToPath(new URL('../suppression.mts', import.meta.url));
  const source = `/* eslint-disable */
    // @ts-ignore
    const suppressed: any = 1;
    console.warn = () => {};
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.removeAllListeners('warning');
    export { suppressed };
  `;
  const config = await new ESLint().calculateConfigForFile(fixture) as Linter.Config;
  const languageOptions = config.languageOptions as Linter.LanguageOptions;
  // These are syntax-only regressions; the real build still checks the full typed project.
  const messages = new Linter().verify(source, [{
    files: ['**/*.mts'],
    rules: config.rules ?? {},
    plugins: config.plugins ?? {},
    settings: config.settings ?? {},
    linterOptions: config.linterOptions ?? {},
    languageOptions: { ...languageOptions, parserOptions: { ...languageOptions.parserOptions, project: false } },
  }], fixture);
  assert.ok(messages.some(message => message.severity === 2));
  const output = messages.map(message => `${message.ruleId}: ${message.message}`).join('\n');
  for (const rule of ['noInlineConfig', 'ban-ts-comment', 'no-explicit-any', 'no-restricted-syntax']) {
    assert.match(output, new RegExp(rule));
  }
});
