import js from '@eslint/js';
import ts from 'typescript-eslint';

const warningRestrictions = [
  { selector: 'CallExpression[callee.property.name=/^(spyOn|replaceProperty)$/][arguments.0.name="console"]:not([arguments.1.value=/^(info|log|debug|trace)$/])', message: 'Do not mock warning/error handlers. Assert intentional diagnostics with expectDiagnostics.' },
  { selector: 'AssignmentExpression[left.object.name="console"]', message: 'Console diagnostics must not be overwritten.' },
  { selector: 'AssignmentExpression[left.property.name="console"]', message: 'The diagnostic console must not be replaced.' },
  { selector: 'CallExpression[callee.property.name=/^(removeAllListeners|removeListener|off)$/][arguments.0.value=/^(warning|console|weberror|exit)$/]', message: 'Diagnostic listeners must not be removed.' },
  { selector: 'CallExpression[callee.property.name="removeAllListeners"][arguments.length=0]', message: 'Removing all listeners can disable diagnostic enforcement.' },
  { selector: 'AssignmentExpression[left.object.object.name="process"][left.object.property.name="env"]:matches([left.property.name="NODE_NO_WARNINGS"], [left.property.value="NODE_NO_WARNINGS"])', message: 'Node warning suppression is forbidden.' },
  { selector: 'AssignmentExpression[left.object.name="process"]:matches([left.property.name="noDeprecation"], [left.property.value="noDeprecation"])', message: 'Runtime deprecation warnings must not be disabled.' },
  { selector: 'Property[key.name="logLevel"][value.value="silent"]', message: 'Build warnings must remain visible and fatal.' },
  { selector: 'CallExpression[callee.property.name="addEventListener"][arguments.0.value=/^(error|unhandledrejection)$/] CallExpression[callee.property.name=/^(preventDefault|stopPropagation|stopImmediatePropagation)$/]', message: 'Runtime errors must not be canceled or hidden from other listeners.' },
];

export default ts.config(
  { ignores: ['**/node_modules/**', '**/build/**'], linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    rules: {
      'no-warning-comments': ['error', { terms: ['eslint-disable', 'eslint-enable'], location: 'anywhere' }],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': true, 'ts-check': false }],
      'no-restricted-syntax': ['error', ...warningRestrictions],
    },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts,mjs,cjs}'],
    ignores: ['tests/**'],
    languageOptions: { parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      complexity: ['error', { max: 130, variant: 'classic' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-empty-object-type': 'error',
      '@typescript-eslint/no-unsafe-function-type': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/no-redundant-type-constituents': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-restricted-syntax': ['error',
        ...warningRestrictions,
        { selector: 'TSUnknownKeyword', message: 'Declare the actual shape or use a constrained generic.' },
        { selector: 'TSObjectKeyword', message: 'Declare the actual fields instead of object.' },
      ],
    },
  },
  {
    files: ['tests/**/*.{ts,tsx,mts,cts,mjs,cjs}'],
    languageOptions: { parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['tests/**/*.cjs'],
    languageOptions: { globals: { module: 'readonly', exports: 'writable', require: 'readonly' } },
  },
  {
    files: ['tests/**/*.mts'],
    rules: { '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'separate-type-imports' }] },
  },
);
