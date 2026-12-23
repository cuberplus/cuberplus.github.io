export function lowercaseWideMoves(algorithm: string): string {
  return algorithm.replace(/\/\/[^\r\n]*|(?<![A-Za-z])[URFDLB]w(?![A-Za-z])/g,
    token => token.startsWith('//') ? token : token[0].toLowerCase());
}
