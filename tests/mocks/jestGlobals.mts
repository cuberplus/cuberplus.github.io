import swcJest from '@swc/jest';
import type { Options, Program } from '@swc/core';
import type { SyncTransformer } from '@jest/transform';

export function useGlobalJest(program: Program): Program {
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== '@jest/globals') continue;
    // SWC hoists global jest.mock calls, but not calls through imported bindings.
    statement.specifiers = statement.specifiers.filter(specifier => specifier.type !== 'ImportSpecifier'
      || specifier.local.value !== 'jest'
      || (specifier.imported?.value ?? 'jest') !== 'jest');
  }
  return program;
}

export function createTransformer(options: Options = {}): SyncTransformer {
  const ordinary = swcJest.createTransformer(options);
  const hoisting = swcJest.createTransformer({ ...options, plugin: useGlobalJest });
  const process = ordinary.process, mockedProcess = hoisting.process;
  if (!process || !mockedProcess) throw new Error('SWC must provide synchronous Jest transforms.');
  return {
    ...ordinary,
    process(source, filename, jestOptions) {
      return (source.includes('@jest/globals') ? mockedProcess : process)(source, filename, jestOptions);
    },
  };
}
