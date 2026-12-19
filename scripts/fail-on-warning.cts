let warningSeen = false;
const reportWarning = process.stderr.write.bind(process.stderr);
function fail(warning: Error): never {
  warningSeen = true;
  process.exitCode = 1;
  reportWarning(`${warning.stack ?? warning.message}\n`);
  throw warning;
}

const { inspect } = process.getBuiltinModule('util');
Object.defineProperty(console, 'warn', {
  configurable: false, writable: false,
  value: (...messages: Parameters<typeof console.warn>) => fail(new Error(`Console warning: ${inspect(messages)}`)),
});
const reportError = console.error.bind(console);
Object.defineProperty(console, 'error', {
  configurable: false, writable: false,
  value: (...messages: Parameters<typeof console.error>) => {
    warningSeen = true;
    process.exitCode = 1;
    reportError(...messages);
  },
});
Object.defineProperty(globalThis, 'console', { configurable: false, writable: false, value: console });
Object.defineProperty(process, 'emitWarning', {
  configurable: false, writable: false,
  value: (warning: string | Error) => fail(typeof warning === 'string' ? new Error(warning) : warning),
});
Object.defineProperty(process, 'noDeprecation', { configurable: false, writable: false, value: false });
process.on('warning', fail);
process.on('exit', () => { if (warningSeen) process.exitCode = 1; });

const options = `${process.execArgv.join(' ')} ${process.env['NODE_OPTIONS'] ?? ''}`;
if (process.env['NODE_NO_WARNINGS'] || /(?:^|\s)--(?:no-warnings|no-deprecation|disable-warning)(?:[=\s]|$)/.test(options)) {
  fail(new Error('Warning suppression flags and NODE_NO_WARNINGS are forbidden.'));
}

const arguments_ = process.argv.slice(2);
for (let index = 0; index < arguments_.length; index++) {
  const [option, inlineValue] = arguments_[index].split('=', 2);
  const value = inlineValue ?? arguments_[index + 1];
  if ((['--silent', '--quiet', '--noCheck'].includes(option) && value !== 'false') ||
      ['--no-warn-ignored', '--no-config-lookup'].includes(option) ||
      (option === '--max-warnings' && value !== '0') ||
      (['--logLevel', '-l'].includes(option) && ['silent', 'error'].includes(value ?? '')) ||
      (['--config', '-c', '--ignore-pattern', '--ignore-path'].includes(option)) ||
      (option === '--rule' && /:\s*(?:["']?(?:off|0)\b|\[\s*["']?(?:off|0)\b)/.test(value ?? ''))) {
    fail(new Error(`Diagnostic suppression option is forbidden: ${option}`));
  }
}
