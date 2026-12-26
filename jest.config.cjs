const shared = {
  rootDir: __dirname,
  // Avoid VM global-proxy overhead in statistics and IndexedDB key comparisons.
  sandboxInjectedGlobals: ['Object', 'Array', 'Math', 'Number', 'Map', 'Set', 'String', 'JSON'],
  setupFilesAfterEnv: ['<rootDir>/tests/mocks/warnings.ts'],
  modulePathIgnorePatterns: ['<rootDir>/timer/package.json', '<rootDir>/scrambler/package.json', '<rootDir>/smartcubeanalyzer/package.json', '<rootDir>/build/'],
  moduleNameMapper: {
    '^cubing/(.*)$': '<rootDir>/node_modules/cubing/dist/lib/cubing/$1/index.js',
    '^random-uint-below$': '<rootDir>/node_modules/random-uint-below/dist/esm/index.js',
    '^@cuberplus/navigation$': '<rootDir>/shared/navigation/index.tsx',
    '^react$': require.resolve('react'),
    '^react-dom$': require.resolve('react-dom'),
    '^react-dom/client$': require.resolve('react-dom/client'),
    '^react/jsx-runtime$': require.resolve('react/jsx-runtime'),
    '^@testing-library/react$': require.resolve('@testing-library/react'),
    '\\.(css|png|jpe?g|gif|svg)$': '<rootDir>/tests/mocks/asset.cjs',
    '^.+/Workers/createChartWorker$': '<rootDir>/tests/mocks/createChartWorker.ts',
    '^.+/createDataWorker$': '<rootDir>/tests/mocks/dataWorker.ts',
  },
};
const common = {
  ...shared,
  transformIgnorePatterns: ['node_modules[/\\\\](?!(cubing|three|@cubing|random-uint-below|smartcube-web-bluetooth)[/\\\\])'],
  transform: {
    '^.+\\.tsx?$': ['<rootDir>/tests/mocks/jestGlobals.mts', {
      jsc: { parser: { syntax: 'typescript', tsx: true }, target: 'es2022',
        transform: { react: { runtime: 'automatic' } } },
      module: { type: 'commonjs' },
    }],
    '^.+\\.m?js$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
};
module.exports = {
  testSequencer: '<rootDir>/tests/mocks/fastFirstSequencer.mts',
  reporters: ['default', '<rootDir>/tests/mocks/timeBudgetReporter.cts'],
  projects: [
    { ...common, displayName: 'site', testEnvironment: 'jsdom', testMatch: ['<rootDir>/tests/site/**/*.test.ts?(x)', '<rootDir>/tests/scrambler/**/*.test.ts?(x)'] },
    { ...common, displayName: 'analyzer', testEnvironment: 'node', testMatch: ['<rootDir>/tests/analyzer/**/*.test.ts?(x)'] },
    {
      ...common, displayName: 'timer', testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/timer/**/*.test.ts'],
    },
  ],
};
